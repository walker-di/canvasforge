// Mode 2 (CF-402): the editable composition — the document as positioned DOM animated by Web
// Animations (one paused `element.animate()` per element and property, seeked by HyperFrames).
// Pure (no DOM, no clock): it writes text. The maths follow the renderer (core
// resolveNodeState, localMatrix, placeImage, transitionUniforms / transition3dGeometry, cameraTransform).
import {
	EFFECT_PHASE_PRESETS,
	MAX_LAYER_PARALLAX,
	TRANSITION_3D_CAMERA_DISTANCE,
	TRANSITION_3D_SHADE,
	TRANSITION_SOFT_EDGE_PX,
	ZOOM_TRANSITION_SCALE,
	applyMatrix,
	clampCornerRadius,
	colorAdjustmentMatrix,
	effectAmount,
	evalEffects,
	invertMatrix,
	isAnimated,
	isNeutralFilter,
	layerCameraTransform,
	layoutText,
	linearGradientLine,
	multiplyMatrix,
	nodeIntrinsicSize,
	parsePathData,
	PathDataError,
	placeImage,
	recolorSvg,
	resolveTimeline,
	sampleNormRect,
	sampleNumber,
	sanitizeSvg,
	sceneMasks,
	shapeVertices,
	totalDurationMs,
	transitionEasing,
	unionRects,
	decodeUtf8,
	encodeUtf8,
	sha256Hex,
	type Animatable,
	type CFDocument,
	type Easing,
	type EffectRef,
	type Filter,
	type Keyframe,
	type Matrix,
	type Node,
	type NormRect,
	type Paint,
	type PathCommand,
	type Rect,
	type Scene,
	type ShapeNode,
	type PathNode,
	type Stroke,
	type TextLayout,
	type TextMeasurer,
	type TextNode,
	type TextStyle,
	type Transition,
	type VideoNode
} from '@canvasforge/core';
import type { AudioElementSpec } from '../audio.js';
import { compositionId } from '../html.js';
import { bezierRange, LINEAR, sampledEasing, segmentEasings, truncatedEasingRange } from './ease.js';
import { IdAllocator, cssColor, eventMs, eventSec, familyName, fontFamilyCss, hexAlpha, html, num, sec } from './format.js';
import { EDITABLE_BLUR_SIGMA_PER_STRENGTH, EDITABLE_DROP_SHADOW_SIGMA_BASE_PX, EDITABLE_DROP_SHADOW_SIGMA_PER_BLUR, contentBounds, normalizedBox, worldMatrix } from './geometry.js';
import { sniffImage } from './image-info.js';
import { Tracks } from './tracks.js';
import { contentAnimated, editableTransitionSupported, keyframeTimes, maskSupport, sceneNodes, sceneParents, subtreeHasBlend, transformAnimated, translateOnly, type MaskSupport } from './support.js';

/** One raster image of a node drawn from rasters: node-local `box`, shown over document ms `[startMs, endMs)` (`null` = always, a static raster). */
export interface RasterImage {
	readonly path: string;
	readonly box: Rect;
	readonly startMs: number | null;
	readonly endMs: number | null;
}

/** Inputs of {@link buildEditableComposition}. */
export interface EditableBuildInput {
	/** The validated document, template resolved, asset `src` rewritten (exporter `prepareDocument`). */
	readonly doc: CFDocument;
	readonly fps: number;
	/** Project file of each loaded asset. */
	readonly pathOf: ReadonlyMap<string, string>;
	/** Bytes of a project file (SVG markup, image headers). */
	readonly fileBytes: (path: string) => Uint8Array | undefined;
	readonly measurer?: TextMeasurer | undefined;
	/** Rasters of the nodes drawn from rasters, by `rasterKey`. */
	readonly rasters: ReadonlyMap<string, readonly RasterImage[]>;
	readonly audio: readonly AudioElementSpec[];
}

/** Result of {@link buildEditableComposition}. */
export interface EditableBuildResult {
	readonly html: string;
	/** Project files the composition references (asset files and rasters), plus files it wrote (recoloured SVGs). */
	readonly usedPaths: ReadonlySet<string>;
	readonly extraFiles: ReadonlyMap<string, Uint8Array>;
}

/** Key of a node's rasters in {@link EditableBuildInput.rasters}. */
export function rasterKey(sceneId: string, nodeId: string): string {
	return `${sceneId}\u0000${nodeId}`;
}

/** PixiJS's default stroke `miterLimit`. */
const MITER_LIMIT = 10;
/** Samples of the `bounce` in-effect's `linear()` easing (multiples of 6, so its three kinks are exact). */
const BOUNCE_SAMPLES = 192;
/** Most `linear()` samples of one half-wave of a loop effect. */
const WAVE_MAX_SAMPLES = 128;
/** Most time samples of a filtered group's moving content (see `filterContentBounds`). */
const FILTER_BOUNDS_SAMPLES = 2000;
/** Hard cap on generated segments per loop effect so tiny periods cannot OOM/stall. */
const MAX_LOOP_SEGMENTS = 10_000;
const GRAPHEME_SEGMENTER = new Intl.Segmenter('und', { granularity: 'grapheme' });

const BLEND_CSS: Readonly<Record<NonNullable<Node['blendMode']>, string>> = {
	normal: 'normal',
	multiply: 'multiply',
	screen: 'screen',
	add: 'plus-lighter',
	overlay: 'overlay'
};

/** A visibility window in document ms (`[start, end)`). */
interface Span {
	start: number;
	end: number;
}

interface SceneTiming {
	scene: Scene;
	index: number;
	startMs: number;
	endMs: number;
	/** First document ms the scene is drawn (its incoming transition starts). */
	visibleStartMs: number;
	/** Incoming transition window, ms (0 = cut). */
	transitionMs: number;
	transition: Exclude<Transition, { kind: 'cut' }> | undefined;
}

interface NodeContext {
	timing: SceneTiming;
	/** The parent's visible span (the scene's for a layer child). */
	parentSpan: Span;
	/** The node's local clip window intersected with its groups', scene-local ms. */
	parentWindow: Span;
}

/** One effect of a node, with its element and kinds. */
interface EffectPart {
	effect: EffectRef;
	translate: boolean;
	rotate: boolean;
	scale: boolean;
	opacity: boolean;
}

/** Writers of one element of a node's transform chain. */
interface ChainElement {
	id: string;
	translate?: 'base' | EffectPart;
	rotate?: 'base' | EffectPart;
	scale?: 'base' | EffectPart;
	opacity?: 'base' | EffectPart;
	/** A skew element: a `static` matrix, or CSS variables animated by Web Animations. */
	skew?: 'static' | 'vars';
}

/** The parts of a Pixi transform an effect writes (core evalEffects). */
function effectKinds(effect: EffectRef, node: Node): EffectPart | null {
	if (!(EFFECT_PHASE_PRESETS[effect.phase] as readonly string[]).includes(effect.preset)) return null;
	if (effect.preset === 'typewriter') return null;
	const part: EffectPart = { effect, translate: false, rotate: false, scale: false, opacity: false };
	switch (effect.preset) {
		case 'fade':
			part.opacity = true;
			break;
		case 'slide_up':
			part.translate = part.opacity = true;
			break;
		case 'zoom':
			part.scale = part.opacity = true;
			break;
		case 'spin':
			part.rotate = true;
			part.opacity = effect.phase !== 'loop';
			break;
		case 'float':
		case 'orbit':
		case 'bounce':
			part.translate = true;
			break;
		case 'pulse':
			part.scale = true;
			break;
	}
	void node;
	return part;
}

/** The custom properties (and `opacity`) of an animated chain element. */
type ChainProperty = '--cf-x' | '--cf-y' | '--cf-r' | '--cf-s' | '--cf-sx' | '--cf-sy' | 'opacity';

function animatableKeyframes(value: Animatable<number>): readonly Keyframe<number>[] | null {
	return isAnimated(value) && value.keyframes.length > 1 ? value.keyframes : null;
}

/** Builds one composition; see {@link buildEditableComposition}. */
class Composition {
	readonly ids = new IdAllocator();
	readonly tracks = new Tracks();
	/** Custom properties animated by Web Animations (registered `<number>`s, so they interpolate), with `inherits`. */
	readonly registered = new Map<string, boolean>();
	readonly defs: string[] = [];
	readonly css: string[] = [];
	readonly stageVars: string[] = [];
	readonly usedPaths = new Set<string>();
	readonly extraFiles = new Map<string, Uint8Array>();
	private readonly layouts = new Map<TextNode, TextLayout>();
	private readonly svgFiles = new Map<string, Promise<string | null>>();
	private readonly sceneCache = new Map<string, { masks: ReturnType<typeof sceneMasks>; parents: ReturnType<typeof sceneParents>; byId: ReturnType<typeof sceneNodes> }>();
	readonly timings: SceneTiming[];

	private sceneMeta(scene: Scene): { masks: ReturnType<typeof sceneMasks>; parents: ReturnType<typeof sceneParents>; byId: ReturnType<typeof sceneNodes> } {
		let cached = this.sceneCache.get(scene.id);
		if (!cached) {
			cached = { masks: sceneMasks(scene), parents: sceneParents(scene), byId: sceneNodes(scene) };
			this.sceneCache.set(scene.id, cached);
		}
		return cached;
	}
	readonly outWidth: number;
	readonly outHeight: number;

	constructor(private readonly input: EditableBuildInput) {
		const doc = input.doc;
		this.outWidth = doc.width;
		this.outHeight = doc.height;
		const segments = resolveTimeline(doc);
		this.timings = segments.map((segment, index) => {
			const previous = segments[index - 1];
			const transitionIn = segment.scene.transitionIn;
			const transition = index > 0 && transitionIn && transitionIn.kind !== 'cut' && transitionIn.durationMs > 0 ? transitionIn : undefined;
			const transitionMs = transition && previous ? Math.min(transition.durationMs, previous.durationMs) : 0;
			return {
				scene: segment.scene,
				index,
				startMs: segment.startMs,
				endMs: segment.endMs,
				visibleStartMs: segment.startMs - transitionMs,
				transitionMs,
				transition: transitionMs > 0 ? transition : undefined
			};
		});
	}

	// ------------------------------------------------------------ animation tracks

	/** Register an animated custom property (`inherits` for the transition progress the scenes read from the stage). */
	register(name: string, inherits = false): void {
		if (!this.registered.has(name)) this.registered.set(name, inherits);
	}

	/** A visibility change of element `id` at an event time (see `eventMs`); `initiallyVisible` is its state at time 0. */
	private visibility(id: string, visible: boolean, ms: number, initiallyVisible: boolean): void {
		this.tracks.set(id, 'visibility', eventMs(ms), visible ? 'inherit' : 'hidden', initiallyVisible ? 'inherit' : 'hidden');
	}

	/**
	 * Segments of one keyframed value on element `id`: one per pair of
	 * keyframes with the earlier keyframe's easing (core `sample`), placed at
	 * scene start + `atMs`; equal times are a jump. `map` turns a value into
	 * the track's value.
	 */
	private keyframes(id: string, property: string, frames: readonly Keyframe<number>[], sceneStartMs: number, initial: number, map: (value: number) => number = (value) => value): void {
		for (let i = 0; i + 1 < frames.length; i++) {
			const from = frames[i] as Keyframe<number>;
			const to = frames[i + 1] as Keyframe<number>;
			if (!(to.atMs > from.atMs)) {
				this.tracks.set(id, property, eventMs(sceneStartMs + to.atMs), map(to.value), initial);
				continue;
			}
			this.tracks.tween(id, property, sceneStartMs + from.atMs, sceneStartMs + to.atMs, map(from.value), map(to.value), from.easing, initial);
		}
	}

	/**
	 * A segment of a loop effect's value over scene-local `[a, cut]`, part of
	 * the monotonic piece `[a, b]` (`cut <= b`): its end values are the
	 * values at `a` and `b`, its `linear()` easing samples `value` (core's own
	 * formula) over `[a, cut]`, densely enough that the polyline stays within
	 * about 1e-4 of the curve's change.
	 */
	private wave(id: string, property: string, timing: SceneTiming, a: number, b: number, cut: number, value: (localMs: number) => number, initial: number): void {
		if (!(cut > a)) return;
		const from = value(a);
		const to = value(b);
		const change = to - from;
		if (!(Math.abs(change) > 1e-9)) return;
		const samples = Math.min(WAVE_MAX_SAMPLES, Math.max(16, Math.ceil(Math.PI * Math.sqrt(Math.abs(change) / 0.0016))));
		const easing = sampledEasing((u) => (value(a + (cut - a) * u) - from) / change, samples);
		this.tracks.segment(id, property, timing.startMs + a, timing.startMs + cut, from, to, easing, initial);
	}

	// ------------------------------------------------------------ text

	private layout(node: TextNode): TextLayout {
		let layout = this.layouts.get(node);
		if (!layout) {
			const measurer = this.input.measurer;
			if (!measurer) throw new Error('a text measurer is required');
			layout = layoutText({ text: node.text, runs: node.runs, base: node.base, paragraph: node.paragraph, width: node.width }, measurer);
			this.layouts.set(node, layout);
		}
		return layout;
	}

	readonly textHeight = (node: TextNode): number => this.layout(node).height;

	private size(node: Node): { width: number; height: number } {
		return nodeIntrinsicSize(node, this.textHeight);
	}

	// ------------------------------------------------------------ paints and filters

	private fillAttributes(paint: Paint | undefined, box: Rect, defs: string[]): string {
		if (paint === undefined) return 'fill="none"';
		if (typeof paint === 'string') {
			const { hex, alpha } = hexAlpha(paint);
			return alpha < 1 ? `fill="${hex}" fill-opacity="${num(alpha)}"` : `fill="${hex}"`;
		}
		const id = this.ids.id('g', 'paint');
		const stops = [...paint.stops]
			.sort((a, b) => a.offset - b.offset)
			.map((stop) => {
				const { hex, alpha } = hexAlpha(stop.color);
				return `<stop offset="${num(Math.min(1, Math.max(0, stop.offset)))}" stop-color="${hex}"${alpha < 1 ? ` stop-opacity="${num(alpha)}"` : ''}></stop>`;
			})
			.join('');
		if (paint.type === 'linear') {
			const line = linearGradientLine(box, paint.angle ?? 0);
			defs.push(`<linearGradient id="${id}" gradientUnits="userSpaceOnUse" x1="${num(line.start.x)}" y1="${num(line.start.y)}" x2="${num(line.end.x)}" y2="${num(line.end.y)}">${stops}</linearGradient>`);
		} else {
			defs.push(`<radialGradient id="${id}" gradientUnits="objectBoundingBox" cx="0.5" cy="0.5" r="0.5">${stops}</radialGradient>`);
		}
		return `fill="url(#${id})"`;
	}

	private strokeAttributes(stroke: Stroke | undefined): string {
		if (!stroke || !(stroke.width > 0)) return '';
		const { hex, alpha } = hexAlpha(stroke.color);
		const dash = (stroke.dash ?? []).filter((value) => Number.isFinite(value) && value >= 0);
		const parts = [`stroke="${hex}"`, `stroke-width="${num(stroke.width)}"`];
		if (alpha < 1) parts.push(`stroke-opacity="${num(alpha)}"`);
		if (stroke.cap === 'round') parts.push('stroke-linecap="round"');
		if (stroke.join === 'round') parts.push('stroke-linejoin="round"');
		else parts.push(`stroke-miterlimit="${MITER_LIMIT}"`);
		if (dash.length > 0 && dash.some((value) => value > 0)) parts.push(`stroke-dasharray="${dash.map((value) => num(value)).join(' ')}"`);
		return parts.join(' ');
	}

	/**
	 * The CSS `filter` of a node's content box (chroma keys excluded; a node
	 * with one is drawn from rasters): SVG `<filter>`s referenced by
	 * `url(#…)`, with exact matrices for colour filters, `feGaussianBlur` and
	 * `feDropShadow` calibrated like exporter-svg. A blur whose strength is
	 * keyframed is a CSS `blur()` of a registered custom property
	 * (`--cf-b<index>`, the Gaussian's standard deviation in px) animated by
	 * Web Animations, between the SVG filters of the filters before and after
	 * it (Web Animations cannot animate an SVG attribute such as
	 * `stdDeviation`). `contentId` / `vars` are then the content box's id and
	 * initial custom properties.
	 */
	private filter(node: Node, filters: readonly Filter[], timing: SceneTiming): { value: string; contentId?: string; vars?: string } | undefined {
		const sigma = (value: number): number => Math.max(0, value) * EDITABLE_BLUR_SIGMA_PER_STRENGTH;
		// The region every SVG filter of the chain covers: the content bounds plus the spread of all filters.
		let pad = 0;
		for (const filter of filters) {
			if (isNeutralFilter(filter) || filter.type === 'chroma_key') continue;
			if (filter.type === 'blur') {
				let max = sigma(sampleNumber(filter.strength, 0));
				for (const frame of animatableKeyframes(filter.strength) ?? []) max = Math.max(max, sigma(frame.value));
				pad += 3 * max;
			} else if (filter.type === 'drop_shadow') {
				const spread = filter.blur > 0 ? filter.blur * EDITABLE_DROP_SHADOW_SIGMA_PER_BLUR + EDITABLE_DROP_SHADOW_SIGMA_BASE_PX : 0;
				pad += 3 * spread + Math.max(Math.abs(filter.offsetX), Math.abs(filter.offsetY));
			}
		}
		let region: string | undefined;
		const regionAttributes = (): string => {
			if (region === undefined) {
				const box = this.filterContentBounds(node, timing.scene.durationMs);
				const margin = pad + 4 + 0.05 * Math.max(box.width, box.height);
				region = `filterUnits="userSpaceOnUse" x="${num(box.x - margin)}" y="${num(box.y - margin)}" width="${num(box.width + 2 * margin)}" height="${num(box.height + 2 * margin)}" color-interpolation-filters="sRGB"`;
			}
			return region;
		};
		const parts: string[] = [];
		const vars: string[] = [];
		let contentId: string | undefined;
		let primitives: string[] = [];
		let previous = 'SourceGraphic';
		const flush = (): void => {
			if (primitives.length === 0) return;
			const id = this.ids.id('f', node.id);
			this.defs.push(`<filter id="${id}" ${regionAttributes()}>${primitives.join('')}</filter>`);
			parts.push(`url(#${id})`);
			primitives = [];
			previous = 'SourceGraphic';
		};
		filters.forEach((filter, index) => {
			if (isNeutralFilter(filter) || filter.type === 'chroma_key') return;
			const result = `r${index}`;
			switch (filter.type) {
				case 'blur': {
					const frames = animatableKeyframes(filter.strength);
					const initial = sigma(sampleNumber(filter.strength, 0));
					if (frames) {
						flush();
						contentId ??= this.ids.id('c', node.id);
						const variable = `--cf-b${index}`;
						this.register(variable);
						vars.push(`${variable}:${num(initial, 6)}`);
						this.keyframes(contentId, variable, frames, timing.startMs, initial, sigma);
						parts.push(`blur(calc(var(${variable}) * 1px))`);
						return;
					}
					primitives.push(`<feGaussianBlur in="${previous}" stdDeviation="${num(initial)}" result="${result}"></feGaussianBlur>`);
					break;
				}
				case 'color':
				case 'color_matrix': {
					const matrix = filter.type === 'color' ? colorAdjustmentMatrix(filter) : filter.matrix;
					primitives.push(`<feColorMatrix in="${previous}" type="matrix" values="${matrix.map((value) => num(value, 6)).join(' ')}" result="${result}"></feColorMatrix>`);
					break;
				}
				case 'drop_shadow': {
					const { hex, alpha } = hexAlpha(filter.color);
					const spread = filter.blur > 0 ? filter.blur * EDITABLE_DROP_SHADOW_SIGMA_PER_BLUR + EDITABLE_DROP_SHADOW_SIGMA_BASE_PX : 0;
					primitives.push(
						`<feDropShadow in="${previous}" dx="${num(filter.offsetX)}" dy="${num(filter.offsetY)}" stdDeviation="${num(spread)}" flood-color="${hex}" flood-opacity="${num(Math.min(1, Math.max(0, filter.alpha * alpha)))}" result="${result}"></feDropShadow>`
					);
					break;
				}
			}
			previous = result;
		});
		flush();
		if (parts.length === 0) return undefined;
		return { value: parts.join(' '), ...(contentId ? { contentId, vars: vars.join(';') } : {}) };
	}

	/**
	 * Node-local box a filter region must cover: the content bounds, or for a
	 * group whose children move, the union of its children's bounds over the
	 * whole scene (sampled every 1/60 s, at most {@link FILTER_BOUNDS_SAMPLES}
	 * times, plus every keyframe time of the subtree). The browser crops a
	 * filter's output to its region, while the renderer sizes filter bounds
	 * every frame.
	 */
	private filterContentBounds(node: Node, sceneDurationMs: number): Rect {
		const first = contentBounds(node, 0, sceneDurationMs, this.textHeight);
		if (node.type !== 'group' || !contentAnimated(node) || !(sceneDurationMs > 0)) return first;
		const times = new Set<number>(keyframeTimes(node));
		const step = Math.max(1000 / 60, sceneDurationMs / FILTER_BOUNDS_SAMPLES);
		for (let t = 0; t < sceneDurationMs; t += step) times.add(t);
		times.add(Math.max(0, sceneDurationMs - 1e-3));
		const rects: Rect[] = [];
		if (first.width > 0 || first.height > 0) rects.push(first);
		for (const t of times) {
			if (!(t >= 0 && t <= sceneDurationMs)) continue;
			const rect = contentBounds(node, t, sceneDurationMs, this.textHeight);
			if (rect.width > 0 || rect.height > 0) rects.push(rect);
		}
		return unionRects(rects) ?? first;
	}

	// ------------------------------------------------------------ content

	private shapeContent(node: ShapeNode): string {
		const box = normalizedBox(node.width, node.height);
		const simple = (node.shape === 'rect' || node.shape === 'ellipse') && typeof node.fill === 'string' && !(node.stroke && node.stroke.width > 0);
		if (simple) {
			const radius = node.shape === 'ellipse' ? '50%' : clampCornerRadius(node) > 0 ? `${num(clampCornerRadius(node))}px` : '';
			return `<div class="cf-fill" style="left:${num(box.x)}px;top:${num(box.y)}px;width:${num(box.width)}px;height:${num(box.height)}px;background:${cssColor(node.fill as string)}${radius ? `;border-radius:${radius}` : ''}"></div>`;
		}
		const defs: string[] = [];
		const paint = `${this.fillAttributes(node.fill, box, defs)} ${this.strokeAttributes(node.stroke)}`.trim();
		let shape: string;
		if (node.shape === 'rect') {
			const radius = clampCornerRadius(node);
			shape = `<rect x="${num(box.x)}" y="${num(box.y)}" width="${num(box.width)}" height="${num(box.height)}"${radius > 0 ? ` rx="${num(radius)}" ry="${num(radius)}"` : ''} ${paint}></rect>`;
		} else if (node.shape === 'ellipse') {
			shape = `<ellipse cx="${num(node.width / 2)}" cy="${num(node.height / 2)}" rx="${num(Math.abs(node.width) / 2)}" ry="${num(Math.abs(node.height) / 2)}" ${paint}></ellipse>`;
		} else {
			const vertices = shapeVertices(node.shape, node.width, node.height, node.points, node.innerRatio);
			const points: string[] = [];
			for (let i = 0; i + 1 < vertices.length; i += 2) points.push(`${num(vertices[i] as number)},${num(vertices[i + 1] as number)}`);
			shape = `<polygon points="${points.join(' ')}" ${paint}></polygon>`;
		}
		return this.vector(defs, shape);
	}

	private vector(defs: readonly string[], content: string): string {
		return `<svg class="cf-vec" width="1" height="1" aria-hidden="true">${defs.length > 0 ? `<defs>${defs.join('')}</defs>` : ''}${content}</svg>`;
	}

	private pathContent(node: PathNode): string {
		let commands: PathCommand[];
		try {
			commands = parsePathData(node.d);
		} catch (error) {
			if (error instanceof PathDataError) return '';
			throw error;
		}
		if (commands.length === 0) return '';
		const defs: string[] = [];
		const box = contentBounds({ ...node, stroke: undefined }, 0, 0, this.textHeight);
		const paint = `${this.fillAttributes(node.fill, box, defs)} ${this.strokeAttributes(node.stroke)}`.trim();
		return this.vector(defs, `<path d="${pathData(commands)}" ${paint}></path>`);
	}

	/** Text as positioned spans from the shared layout (D7): one span per laid-out run (per grapheme with a typewriter). */
	private textContent(node: TextNode, timing: SceneTiming): string {
		const layout = this.layout(node);
		const measurer = this.input.measurer as TextMeasurer;
		const reveal = typewriterReveal(node, timing);
		let backgrounds = '';
		let glyphs = '';
		let decorations = '';
		for (const line of layout.lines) {
			for (const run of line.runs) {
				const style = run.style;
				if (style.background) backgrounds += this.textBar(node, run, reveal, timing, line.top, line.height, cssColor(style.background));
				if (run.text.length === 0) continue;
				const metrics = measurer.measure('', style);
				const font = runFont(style, metrics.ascent + metrics.descent);
				const top = line.baseline - metrics.ascent;
				const text = run.text.replace(/[\t\n\f\r]/gu, ' ');
				if (!reveal) {
					glyphs += `<span class="cf-run" style="left:${num(run.x)}px;top:${num(top)}px;${font}">${html(text)}</span>`;
				} else {
					// Typewriter: one span per grapheme at its measured offset, shown when the effect reaches its end.
					let offset = 0;
					let graphemesBefore = 0;
					for (const { segment } of GRAPHEME_SEGMENTER.segment(run.text)) {
						const before = run.text.slice(0, offset);
						const x = run.x + measurer.measure(before.replace(/[\t\n\f\r]/gu, ' '), style).width + style.letterSpacing * graphemesBefore;
						offset += segment.length;
						graphemesBefore++;
						const id = this.ids.id('ch', node.id);
						const at = reveal(run.start + offset);
						const hidden = at > timing.startMs || at === Infinity;
						if (hidden && at !== Infinity) this.visibility(id, true, at, false);
						glyphs += `<span class="cf-run" id="${id}" style="left:${num(x)}px;top:${num(top)}px;${font}${hidden ? ';visibility:hidden' : ''}">${html(segment.replace(/[\t\n\f\r]/gu, ' '))}</span>`;
					}
				}
				const { hex, alpha } = hexAlpha(style.fill);
				const thickness = Math.max(1, style.fontSize / 15);
				const rect = (y: number): string => this.textBar(node, run, reveal, timing, y, thickness, alpha < 1 ? cssColor(style.fill) : hex);
				if (style.underline) decorations += rect(line.baseline + style.fontSize * 0.08);
				if (style.strike) decorations += rect(line.baseline - style.fontSize * 0.3 - thickness / 2);
			}
		}
		return backgrounds + glyphs + decorations;
	}

	/**
	 * A run's background or underline / strike bar. With a typewriter it
	 * follows core `truncateLayout`: hidden until the run's first grapheme
	 * shows, then `width x kept / total` graphemes wide (a jump of its
	 * `visibility` and `width` tracks per grapheme).
	 */
	private textBar(node: TextNode, run: TextLayout['lines'][number]['runs'][number], reveal: ((end: number) => number) | null, timing: SceneTiming, top: number, height: number, background: string): string {
		const style = (width: number, hidden: boolean): string => `left:${num(run.x)}px;top:${num(top)}px;width:${num(width)}px;height:${num(height)}px;background:${background}${hidden ? ';visibility:hidden' : ''}`;
		if (!reveal) return `<div class="cf-fill" style="${style(run.width, false)}"></div>`;
		const ends: number[] = [];
		let end = 0;
		for (const { segment } of GRAPHEME_SEGMENTER.segment(run.text)) ends.push((end += segment.length));
		// An empty run (a background only) shows once the count passes its start.
		const steps = ends.length > 0 ? ends.map((value, index) => ({ at: reveal(run.start + value), width: (run.width * (index + 1)) / ends.length })) : [{ at: reveal(run.start + 1), width: run.width }];
		const id = this.ids.id('bar', node.id);
		let initial = 0;
		let shown = false;
		for (const step of steps) {
			if (step.at === Infinity) break;
			if (step.at <= timing.startMs) {
				initial = step.width;
				shown = true;
			}
		}
		for (const step of steps) {
			if (step.at === Infinity) break;
			if (step.at <= timing.startMs) continue;
			this.visibility(id, true, step.at, shown);
			this.tracks.set(id, 'width', eventMs(step.at), `${num(step.width)}px`, `${num(initial)}px`);
		}
		return `<div class="cf-fill" id="${id}" style="${style(initial, !shown)}"></div>`;
	}

	/** An image or video in its box: CSS `object-fit` without a crop, else the core `placeImage` frame in a clipping box. */
	private mediaContent(tag: 'img' | 'video', attributes: string, width: number, height: number, fit: 'fill' | 'contain' | 'cover', crop: NormRect | undefined, source: { width: number; height: number } | undefined, extraStyle = ''): string {
		const box = normalizedBox(width, height);
		if (!(box.width > 0 && box.height > 0)) return '';
		const close = tag === 'video' ? '></video>' : ' />';
		if (!crop || !source) {
			return `<${tag} class="cf-media" ${attributes} style="left:${num(box.x)}px;top:${num(box.y)}px;width:${num(box.width)}px;height:${num(box.height)}px;object-fit:${fit}${extraStyle}"${close}`;
		}
		const { frame, dest } = placeImage(source.width, source.height, box.width, box.height, fit, crop);
		if (!(dest.width > 0 && dest.height > 0)) return '';
		const sx = dest.width / frame.width;
		const sy = dest.height / frame.height;
		return `<div class="cf-crop" style="left:${num(box.x + dest.x)}px;top:${num(box.y + dest.y)}px;width:${num(dest.width)}px;height:${num(dest.height)}px"><${tag} class="cf-media" ${attributes} style="left:${num(-frame.x * sx)}px;top:${num(-frame.y * sy)}px;width:${num(source.width * sx)}px;height:${num(source.height * sy)}px;object-fit:fill${extraStyle}"${close}</div>`;
	}

	private imageContent(node: Extract<Node, { type: 'image' }>): string {
		const doc = this.input.doc;
		const assetId = typeof node.assetId === 'string' ? node.assetId : doc.variables[node.assetId.var]?.default;
		const path = assetId ? this.input.pathOf.get(assetId) : undefined;
		if (!path) return '';
		this.usedPaths.add(path);
		const bytes = this.input.fileBytes(path);
		const info = bytes ? sniffImage(bytes) : null;
		let extra = '';
		if (node.tint) {
			const { hex } = hexAlpha(node.tint);
			const rgb = Number.parseInt(hex.slice(1), 16);
			const id = this.ids.id('tint', node.id);
			// Sprite tint: the texture colour times the tint colour, alpha unchanged.
			this.defs.push(
				`<filter id="${id}" x="0" y="0" width="1" height="1" color-interpolation-filters="sRGB"><feColorMatrix type="matrix" values="${num(((rgb >> 16) & 0xff) / 255, 6)} 0 0 0 0 0 ${num(((rgb >> 8) & 0xff) / 255, 6)} 0 0 0 0 0 ${num((rgb & 0xff) / 255, 6)} 0 0 0 0 0 1 0"></feColorMatrix></filter>`
			);
			extra = `;filter:url(#${id})`;
		}
		return this.mediaContent('img', `src="${html(path)}" alt=""`, node.width, node.height, node.fit, node.crop, info ?? undefined, extra);
	}

	private async svgContent(node: Extract<Node, { type: 'svg' }>): Promise<string> {
		const source = this.input.pathOf.get(node.assetId);
		if (!source) return '';
		const box = normalizedBox(node.width, node.height);
		if (!(box.width > 0 && box.height > 0)) return '';
		const path = await this.svgFile(source, node.recolor);
		if (!path) return '';
		this.usedPaths.add(path);
		// An <img> keeps the asset's own viewBox / preserveAspectRatio (as the renderer's viewport maths) and isolates its ids and styles.
		return `<img class="cf-media" src="${html(path)}" alt="" style="left:${num(box.x)}px;top:${num(box.y)}px;width:${num(box.width)}px;height:${num(box.height)}px" />`;
	}

	/** The SVG file a node shows: the asset sanitised again and recoloured (CF-206), stored by content hash. */
	private svgFile(source: string, recolor: Readonly<Record<string, string>> | undefined): Promise<string | null> {
		const key = `${source}\u0000${JSON.stringify(Object.entries(recolor ?? {}).sort())}`;
		let pending = this.svgFiles.get(key);
		if (!pending) {
			pending = (async () => {
				const bytes = this.input.fileBytes(source);
				if (!bytes) return null;
				let markup: string;
				try {
					markup = recolorSvg(sanitizeSvg(decodeUtf8(bytes)), recolor);
				} catch {
					return null;
				}
				const out = encodeUtf8(markup);
				const path = `assets/${await sha256Hex(out)}.svg`;
				this.extraFiles.set(path, out);
				return path;
			})();
			this.svgFiles.set(key, pending);
		}
		return pending;
	}

	/** `<video>` elements of a video node: one per pass (loops), timed by HyperFrames (`data-start`, `data-media-start`). */
	private videoContent(node: VideoNode, timing: SceneTiming, window: Span): string {
		const path = this.input.pathOf.get(node.assetId);
		if (!path) return '';
		this.usedPaths.add(path);
		const asset = this.input.doc.assets[node.assetId];
		const source = asset?.width && asset.height ? { width: asset.width, height: asset.height } : undefined;
		let out = '';
		for (const pass of videoPasses(node, { start: window.start, end: Math.min(window.end, timing.scene.durationMs) }, asset?.durationMs)) {
			const startMs = timing.startMs + pass.startMs;
			const endMs = timing.startMs + pass.endMs;
			if (!(endMs > startMs)) continue;
			const id = this.ids.id('v', node.id);
			const rate = node.playbackRate;
			const start = eventSec(startMs);
			const mediaStart = Math.max(0, pass.mediaMs / 1000 - (startMs / 1000 - start) * rate);
			const attributes = [
				`id="${id}"`,
				`src="${html(path)}"`,
				`data-start="${num(start, 6)}"`,
				`data-duration="${num(eventSec(endMs) - start, 6)}"`,
				`data-media-start="${num(mediaStart, 6)}"`,
				...(rate !== 1 ? [`data-playback-rate="${num(rate, 6)}"`] : []),
				'muted',
				'playsinline',
				'preload="auto"'
			].join(' ');
			out += this.mediaContent('video', attributes, node.width, node.height, 'fill', node.crop, source);
		}
		return out;
	}

	private rasterContent(images: readonly RasterImage[]): string {
		let out = '';
		for (const image of images) {
			if (!(image.box.width > 0 && image.box.height > 0)) continue;
			this.usedPaths.add(image.path);
			const style = `left:${num(image.box.x)}px;top:${num(image.box.y)}px;width:${num(image.box.width)}px;height:${num(image.box.height)}px`;
			if (image.startMs === null || image.endMs === null) {
				out += `<img class="cf-media" src="${html(image.path)}" alt="" style="${style}" />`;
				continue;
			}
			const start = eventSec(image.startMs);
			const id = this.ids.id('r', image.path.slice(7, 19));
			out += `<img class="cf-media clip" id="${id}" src="${html(image.path)}" alt="" data-start="${num(start, 6)}" data-duration="${num(eventSec(image.endMs) - start, 6)}" style="${style}" />`;
		}
		return out;
	}

	// ------------------------------------------------------------ nodes

	/** Clip window of a node intersected with its groups', scene-local ms (empty when it never shows). */
	private nodeWindow(node: Node, parentWindow: Span): Span {
		const clip = node.clip;
		const start = Math.max(parentWindow.start, clip ? clip.startMs : -Infinity);
		const end = Math.min(parentWindow.end, clip ? clip.startMs + clip.durationMs : Infinity);
		return { start, end };
	}

	/** Visible span in document ms of a local window (local 0 also covers the incoming transition: the scene is drawn at its time 0 then). */
	private docSpan(window: Span, timing: SceneTiming): Span {
		return { start: window.start <= 0 ? timing.visibleStartMs : timing.startMs + window.start, end: Math.min(timing.endMs, timing.startMs + window.end) };
	}

	async node(node: Node, context: NodeContext): Promise<string> {
		const { timing } = context;
		const scene = timing.scene;
		const window = this.nodeWindow(node, context.parentWindow);
		if (!(window.end > window.start) || window.start >= scene.durationMs) return '';
		const span = this.docSpan(window, timing);
		if (!(span.end > span.start)) return '';
		const meta = this.sceneMeta(scene);
		const mask = maskSupport(scene, node, meta.masks, meta.parents, meta.byId);
		if (mask.kind === 'hide') return '';
		const rasters = this.input.rasters.get(rasterKey(scene.id, node.id));
		const size = this.size(node);
		const pivotX = node.transform.anchorX * size.width;
		const pivotY = node.transform.anchorY * size.height;

		// Content, in node-local px.
		let content = '';
		if (rasters) content = this.rasterContent(rasters);
		else {
			switch (node.type) {
				case 'shape':
					content = this.shapeContent(node);
					break;
				case 'path':
					content = this.pathContent(node);
					break;
				case 'text':
					content = this.textContent(node, timing);
					break;
				case 'image':
					content = this.imageContent(node);
					break;
				case 'svg':
					content = await this.svgContent(node);
					break;
				case 'video':
					content = this.videoContent(node, timing, window);
					break;
				case 'group':
					for (const child of node.children) {
						if (!child.visible || child.type === 'audio' || meta.masks.targets.has(child.id)) continue;
						content += await this.node(child, { timing, parentSpan: span, parentWindow: window });
					}
					break;
				default:
					content = '';
			}
		}
		const filter = rasters ? undefined : this.filter(node, node.filters ?? [], timing);
		const contentBox = `<div class="cf-c"${filter?.contentId ? ` id="${filter.contentId}"` : ''} style="${filter?.vars ? `${filter.vars};` : ''}left:${num(-pivotX)}px;top:${num(-pivotY)}px;width:${num(Math.max(0, size.width))}px;height:${num(Math.max(0, size.height))}px${filter ? `;filter:${filter.value}` : ''}">${content}</div>`;

		// Transform chain (outermost first) around the content.
		const chain = this.chain(node, timing);
		let markup = contentBox;
		for (let i = chain.length - 1; i >= 0; i--) markup = `<div class="cf-n" id="${(chain[i] as { id: string; style: string }).id}"${(chain[i] as { style: string }).style ? ` style="${(chain[i] as { style: string }).style}"` : ''}>${markup}</div>`;

		// Mask clip path, visibility and blend mode on the outermost element.
		let outerId = (chain[0] as { id: string }).id;
		const outerStyle: string[] = [];
		if (mask.kind === 'clip') {
			const id = this.ids.id('m', node.id);
			const clip = this.maskClip(scene, node, mask);
			markup = `<div class="cf-n" id="${id}" style="clip-path:${clip}">${markup}</div>`;
			outerId = id;
		}
		const blend = node.blendMode && node.blendMode !== 'normal' ? BLEND_CSS[node.blendMode] : undefined;
		if (blend) outerStyle.push(`mix-blend-mode:${blend}`);
		const parent = context.parentSpan;
		const hiddenAtStart = span.start > parent.start;
		if (hiddenAtStart) {
			outerStyle.push('visibility:hidden');
			this.visibility(outerId, true, span.start, false);
		}
		if (span.end < parent.end) this.visibility(outerId, false, span.end, !hiddenAtStart);
		if (outerStyle.length > 0) markup = injectStyle(markup, outerStyle.join(';'));
		return markup;
	}

	/** The `clip-path` of a supported mask: the target's fill outline in the masked node's parent px (`path()`; inverse masks use `evenodd` with the scene box). */
	private maskClip(scene: Scene, node: Node, mask: Extract<MaskSupport, { kind: 'clip' }>): string {
		const { parents, byId } = this.sceneMeta(scene);
		const target = byId.get(mask.targetId) as ShapeNode | PathNode;
		const parent = parents.get(node.id);
		const toParent = parent ? invertMatrix(worldMatrix(parent, parents, 0, scene.durationMs, this.textHeight)) : ([1, 0, 0, 1, 0, 0] as Matrix);
		const world = worldMatrix(target, parents, 0, scene.durationMs, this.textHeight);
		const m = toParent ? multiplyMatrix(toParent, world) : world;
		let d = transformPath(targetOutline(target), m);
		if (mask.inverse) {
			// The scene box in the parent's px, generously: everything but the target shows.
			const big = 1e6;
			d = `M${-big} ${-big}H${big}V${big}H${-big}Z${d}`;
			return `path(evenodd, '${d}')`;
		}
		return `path('${d}')`;
	}

	/**
	 * The transform chain of a node, outermost first. A node without
	 * animation is one element with its exact CSS `matrix()` (core
	 * `localMatrix` without the pivot, which the content box carries). An
	 * animated node gets elements packed in the renderer's order: position,
	 * effect offsets, effect rotations, effect scales, the node's rotation,
	 * its skew, its scale. Each element's transform is `translate() rotate()
	 * scale()` of registered custom properties (`--cf-x`, `--cf-y`, `--cf-r`,
	 * `--cf-sx` / `--cf-sy` or an effect's uniform `--cf-s`; skew
	 * `--cf-kx` / `--cf-ky`) and its `opacity`, animated by Web Animations.
	 */
	private chain(node: Node, timing: SceneTiming): { id: string; style: string }[] {
		const t = node.transform;
		const parts: EffectPart[] = [];
		for (const effect of node.effects ?? []) {
			const part = effectKinds(effect, node);
			if (part) parts.push(part);
		}
		const animated = transformAnimated(node) || isAnimated(node.opacity) || parts.length > 0;
		const opacity0 = Math.min(1, Math.max(0, sampleNumber(node.opacity, 0)));
		if (!animated) {
			const state = { x: sampleNumber(t.x, 0), y: sampleNumber(t.y, 0), scaleX: sampleNumber(t.scaleX, 0), scaleY: sampleNumber(t.scaleY, 0), rotation: sampleNumber(t.rotation, 0), skewX: sampleNumber(t.skewX, 0), skewY: sampleNumber(t.skewY, 0) };
			if (node.type === 'group' && translateOnly(node) && subtreeHasBlend(node)) {
				// No CSS transform, so no stacking context: blended children reach what is behind the group, as on the stage.
				return [{ id: this.ids.id('n', node.id), style: [`left:${num(state.x)}px;top:${num(state.y)}px`, ...(opacity0 < 1 ? [`opacity:${num(opacity0)}`] : [])].join(';') }];
			}
			const [a, b, c, d] = linearPart(state.rotation, state.skewX, state.skewY, state.scaleX, state.scaleY);
			const style = [`transform:matrix(${num(a, 6)}, ${num(b, 6)}, ${num(c, 6)}, ${num(d, 6)}, ${num(state.x)}, ${num(state.y)})`];
			if (opacity0 < 1) style.push(`opacity:${num(opacity0)}`);
			return [{ id: this.ids.id('n', node.id), style: style.join(';') }];
		}
		const hasSkew = [t.skewX, t.skewY].some((value) => isAnimated(value) || value !== 0);
		// Pack the stages into as few elements as the order of one CSS transform (translate, rotate, scale) allows.
		type Slot = 'translate' | 'rotate' | 'scale' | 'opacity';
		const order: Record<Exclude<Slot, 'opacity'>, number> = { translate: 0, rotate: 1, scale: 2 };
		const elements: ChainElement[] = [];
		const current = (): ChainElement | undefined => elements[elements.length - 1];
		const place = (writer: 'base' | EffectPart, slots: Slot[]): void => {
			const fits = (element: ChainElement | undefined): boolean => {
				if (!element || element.skew) return false;
				for (const slot of slots) {
					if (element[slot] !== undefined) return false;
					if (slot === 'opacity') continue;
					for (const later of ['translate', 'rotate', 'scale'] as const) if (order[later] > order[slot] && element[later] !== undefined) return false;
				}
				return true;
			};
			let element = current();
			if (!fits(element)) {
				element = { id: this.ids.id('n', node.id) };
				elements.push(element);
			}
			for (const slot of slots) (element as Record<Slot, 'base' | EffectPart | undefined>)[slot] = writer;
		};
		place('base', ['translate', 'opacity']);
		const slotsOf = (part: EffectPart): Slot[] => [...(part.translate ? ['translate' as const] : []), ...(part.rotate ? ['rotate' as const] : []), ...(part.scale ? ['scale' as const] : []), ...(part.opacity ? ['opacity' as const] : [])];
		for (const part of parts.filter((p) => !p.translate && !p.rotate && !p.scale)) place(part, slotsOf(part));
		for (const part of parts.filter((p) => p.translate)) place(part, slotsOf(part));
		for (const part of parts.filter((p) => !p.translate && p.rotate)) place(part, slotsOf(part));
		for (const part of parts.filter((p) => !p.translate && !p.rotate && p.scale)) place(part, slotsOf(part));
		place('base', ['rotate']);
		if (hasSkew) elements.push({ id: this.ids.id('n', node.id), skew: isAnimated(t.skewX) || isAnimated(t.skewY) ? 'vars' : 'static' });
		place('base', ['scale']);

		const start = timing.startMs;
		const out: { id: string; style: string }[] = [];
		for (const element of elements) {
			if (element.skew) {
				const kx = sampleNumber(t.skewX, 0);
				const ky = sampleNumber(t.skewY, 0);
				if (element.skew === 'static') {
					const r = Math.PI / 180;
					out.push({ id: element.id, style: `transform:matrix(${num(Math.cos(ky * r), 6)}, ${num(Math.sin(ky * r), 6)}, ${num(Math.sin(kx * r), 6)}, ${num(Math.cos(kx * r), 6)}, 0, 0)` });
				} else {
					this.register('--cf-kx');
					this.register('--cf-ky');
					const frameX = animatableKeyframes(t.skewX);
					const frameY = animatableKeyframes(t.skewY);
					if (frameX) this.keyframes(element.id, '--cf-kx', frameX, start, kx);
					if (frameY) this.keyframes(element.id, '--cf-ky', frameY, start, ky);
					out.push({
						id: element.id,
						style: `--cf-kx:${num(kx, 6)};--cf-ky:${num(ky, 6)};transform:matrix(cos(var(--cf-ky) * 1deg), sin(var(--cf-ky) * 1deg), sin(var(--cf-kx) * 1deg), cos(var(--cf-kx) * 1deg), 0, 0)`
					});
				}
				continue;
			}
			const initial: Partial<Record<ChainProperty, number>> = {};
			for (const slot of ['translate', 'rotate', 'scale', 'opacity'] as const) {
				const writer = element[slot];
				if (writer === undefined) continue;
				if (writer !== 'base') {
					Object.assign(initial, this.effectTracks(element.id, writer, slot, node, timing));
					continue;
				}
				switch (slot) {
					case 'translate':
						initial['--cf-x'] = this.keyframeProperty(element.id, '--cf-x', t.x, start);
						initial['--cf-y'] = this.keyframeProperty(element.id, '--cf-y', t.y, start);
						break;
					case 'rotate':
						initial['--cf-r'] = this.keyframeProperty(element.id, '--cf-r', t.rotation, start);
						break;
					case 'scale':
						initial['--cf-sx'] = this.keyframeProperty(element.id, '--cf-sx', t.scaleX, start);
						initial['--cf-sy'] = this.keyframeProperty(element.id, '--cf-sy', t.scaleY, start);
						break;
					case 'opacity':
						initial.opacity = this.keyframeProperty(element.id, 'opacity', node.opacity, start, true);
						break;
				}
			}
			out.push({ id: element.id, style: this.chainStyle(initial) });
		}
		return out;
	}

	/** Inline style of an animated chain element: its custom properties, the transform that reads them, its opacity. */
	private chainStyle(initial: Partial<Record<ChainProperty, number>>): string {
		const style: string[] = [];
		const transform: string[] = [];
		const value = (name: ChainProperty): string => num(initial[name] as number, 6);
		for (const name of ['--cf-x', '--cf-y', '--cf-r', '--cf-s', '--cf-sx', '--cf-sy'] as const) {
			if (initial[name] === undefined) continue;
			this.register(name);
			style.push(`${name}:${value(name)}`);
		}
		if (initial['--cf-x'] !== undefined) transform.push('translate(calc(var(--cf-x) * 1px), calc(var(--cf-y) * 1px))');
		if (initial['--cf-r'] !== undefined) transform.push('rotate(calc(var(--cf-r) * 1deg))');
		if (initial['--cf-s'] !== undefined) transform.push('scale(var(--cf-s))');
		if (initial['--cf-sx'] !== undefined) transform.push('scale(var(--cf-sx), var(--cf-sy))');
		if (transform.length > 0) style.push(`transform:${transform.join(' ')}`);
		if (initial.opacity !== undefined) style.push(`opacity:${value('opacity')}`);
		return style.join(';');
	}

	/** Track of one keyframed transform value (when keyframed); returns its value at scene time 0. */
	private keyframeProperty(id: string, property: ChainProperty, value: Animatable<number>, sceneStartMs: number, clamp = false): number {
		const map = clamp ? (v: number): number => Math.min(1, Math.max(0, v)) : (v: number): number => v;
		const initial = map(sampleNumber(value, 0));
		const frames = animatableKeyframes(value);
		if (frames) this.keyframes(id, property, frames, sceneStartMs, initial, map);
		return initial;
	}

	/**
	 * Tracks of one preset effect on its element (core `evalEffects`,
	 * CF-307) for one slot, returning the slot's values at scene time 0.
	 * `in` / `out` effects ease with core's `ease_out` (an exact
	 * `cubic-bezier()`), `bounce` with a `linear()` of its curve; loops are
	 * written up to the end of the node's window: `spin` as a linear sawtooth,
	 * the waves (`fade`, `float`, `pulse`, `orbit`) as one segment per
	 * monotonic quarter or half period whose `linear()` easing samples core's
	 * sine.
	 */
	private effectTracks(id: string, part: EffectPart, slot: 'translate' | 'rotate' | 'scale' | 'opacity', node: Node, timing: SceneTiming): Partial<Record<ChainProperty, number>> {
		const effect = part.effect;
		const scene = timing.scene;
		const clip = node.clip;
		const windowStart = clip?.startMs ?? 0;
		const windowEnd = clip ? clip.startMs + clip.durationMs : scene.durationMs;
		const solo = { ...node, effects: [effect] } as Node;
		const properties: ChainProperty[] = slot === 'translate' ? ['--cf-x', '--cf-y'] : slot === 'rotate' ? ['--cf-r'] : slot === 'scale' ? ['--cf-s'] : ['opacity'];
		const read = (property: ChainProperty, localMs: number): number => {
			const delta = evalEffects(solo, localMs, scene.durationMs);
			switch (property) {
				case '--cf-x':
					return delta.dx;
				case '--cf-y':
					return delta.dy;
				case '--cf-r':
					return delta.rotationAdd;
				case '--cf-s':
					return delta.scaleMul;
				default:
					return delta.opacityMul;
			}
		};
		const initial: Partial<Record<ChainProperty, number>> = {};
		for (const property of properties) {
			initial[property] = read(property, 0);
			this.tracks.declare(id, property, initial[property] as number);
		}
		const doc = (localMs: number): number => timing.startMs + localMs;
		const delay = effect.delayMs ?? 0;
		const amount = effectAmount(effect);
		if (effect.phase === 'in' || effect.phase === 'out') {
			const duration = effect.durationMs ?? 500;
			const start = effect.phase === 'in' ? windowStart + delay : windowEnd - delay - duration;
			const end = effect.phase === 'in' ? start + duration : windowEnd - delay;
			const easeOut = segmentEasings('ease_out')[0]!;
			for (const property of properties) {
				const init = initial[property] as number;
				if (!(duration > 0)) {
					const at = effect.phase === 'in' ? start : end;
					if (at > 0) this.tracks.set(id, property, eventMs(doc(at)), read(property, at), init);
				} else if (effect.preset === 'bounce') {
					// dy = -amount (1 - p)² |cos 3πp|: one segment from -amount to 0 along a sampled `linear()`.
					if (property !== '--cf-y' || !(end > 0)) continue;
					const easing = sampledEasing((p) => 1 - (1 - p) * (1 - p) * Math.abs(Math.cos(3 * Math.PI * p)), BOUNCE_SAMPLES);
					if (start < 0) {
						const cut = truncatedEasingRange(easing, -start / duration, 1);
						this.tracks.segment(id, property, doc(0), doc(end), -amount, 0, cut, init);
					} else {
						this.tracks.segment(id, property, doc(start), doc(end), -amount, 0, easing, init);
					}
				} else {
					if (!(end > 0)) continue;
					const from = read(property, start);
					const to = read(property, end);
					if (start < 0) {
						if (from !== to || init !== to) {
							const p0 = -start / duration;
							const sub = easeOut.kind === 'bezier' ? bezierRange(easeOut.points, p0, 1) : undefined;
							if (sub) {
								const change = to - from;
								this.tracks.segment(id, property, doc(0), doc(end), from + change * sub.y0, from + change * sub.y1, sub.easing, init);
							} else {
								this.tracks.segment(id, property, doc(0), doc(end), from, to, truncatedEasingRange(easeOut, p0, 1), init);
							}
						}
					} else if (from !== to || from !== init) {
						this.tracks.tween(id, property, doc(start), doc(end), from, to, 'ease_out', init);
					}
				}
			}
			return initial;
		}
		// Loops: phase 0 until windowStart + delay, then periodic to the window end.
		const period = effect.durationMs ?? 2000;
		const start = windowStart + delay;
		const stop = Math.min(windowEnd, scene.durationMs);
		if (!(period > 0) || !(stop > start)) return initial;
		const half = period / 2;
		const quarter = period / 4;
		/** Monotonic pieces of a wave from `first` (scene ms), `step` apart, cut at the window end. */
		const pieces = (property: ChainProperty, first: number, step: number): void => {
			const value = (localMs: number): number => read(property, localMs);
			let count = 0;
			if (first > start) {
				this.wave(id, property, timing, start, first, Math.min(first, stop), value, initial[property] as number);
				count++;
			}
			for (let a = first; a < stop && count < MAX_LOOP_SEGMENTS; a += step, count++) {
				this.wave(id, property, timing, a, a + step, Math.min(a + step, stop), value, initial[property] as number);
			}
		};
		switch (effect.preset) {
			case 'spin':
				// A linear sawtooth: 0 to amount over each period, then back to 0.
				for (let a = start, count = 0; a < stop && count < MAX_LOOP_SEGMENTS; a += period, count++) {
					const b = Math.min(a + period, stop);
					this.tracks.segment(id, '--cf-r', doc(a), doc(b), 0, (amount * (b - a)) / period, LINEAR, initial['--cf-r'] as number);
				}
				break;
			case 'fade':
				// 1 - amount (0.5 - 0.5 cos 2πu): extremes every half period.
				pieces('opacity', start, half);
				break;
			case 'float':
				// amount sin 2πu: a quarter up, then extreme to extreme every half period.
				pieces('--cf-y', start + quarter, half);
				break;
			case 'pulse':
				pieces('--cf-s', start + quarter, half);
				break;
			case 'orbit':
				pieces('--cf-x', start, half);
				pieces('--cf-y', start + quarter, half);
				break;
		}
		return initial;
	}

	// ------------------------------------------------------------ scenes

	/** CSS of a scene's incoming (on `.cf-scene`) and outgoing (on `.cf-scene-out`) transition, driven by `--cf-t<n>` on the stage. */
	private transitionCss(timing: SceneTiming, next: SceneTiming | undefined): { inStyle: string; outStyle: string; overlay?: string; doors?: [string, string] } {
		let doors: [string, string] | undefined;
		const W = this.outWidth;
		const H = this.outHeight;
		const D = TRANSITION_3D_CAMERA_DISTANCE * Math.max(W, H);
		const shade = (angle: string): string => `brightness(calc(1 - ${num(TRANSITION_3D_SHADE, 4)} * (1 - cos(${angle}))))`;
		const inParts: string[] = [];
		let overlay: string | undefined;
		const transition = timing.transition;
		if (transition) {
			const p = `var(--cf-t${timing.index})`;
			const kind = editableTransitionSupported(transition) ? transition.kind : 'crossfade';
			const soft = TRANSITION_SOFT_EDGE_PX;
			switch (kind) {
				case 'crossfade':
					inParts.push(`opacity:${p}`);
					break;
				case 'fade_color': {
					const color = (transition as { color: string }).color;
					inParts.push(`opacity:clamp(0, calc((${p} - 0.5) * 100000), 1)`);
					overlay = `background:${cssColor(color)};opacity:min(calc(2 * ${p}), calc(2 - 2 * ${p}))`;
					break;
				}
				case 'slide': {
					const [dx, dy] = slideVector((transition as { direction: string }).direction);
					inParts.push(`transform:translate(calc((${p} - 1) * ${dx * 100}%), calc((${p} - 1) * ${dy * 100}%))`);
					break;
				}
				case 'wipe': {
					const direction = (transition as { direction: string }).direction;
					const along = direction === 'left' || direction === 'right' ? W : direction === 'up' || direction === 'down' ? H : (W + H) / Math.SQRT2;
					// The renderer's soft edge is 50 % at p * (length + soft) - soft / 2.
					const pos = `(${p} * ${num(along + soft)}px - ${num(soft / 2)}px)`;
					if (direction === 'left') inParts.push(`clip-path:inset(0 calc(${num(W)}px - ${pos}) 0 0)`);
					else if (direction === 'right') inParts.push(`clip-path:inset(0 0 0 calc(${num(W)}px - ${pos}))`);
					else if (direction === 'up') inParts.push(`clip-path:inset(0 0 calc(${num(H)}px - ${pos}) 0)`);
					else if (direction === 'down') inParts.push(`clip-path:inset(calc(${num(H)}px - ${pos}) 0 0 0)`);
					else inParts.push(`clip-path:polygon(0 0, calc(${pos} * ${num(Math.SQRT2, 6)}) 0, 0 calc(${pos} * ${num(Math.SQRT2, 6)}))`);
					break;
				}
				case 'zoom':
					inParts.push(`transform:scale(calc(${ZOOM_TRANSITION_SCALE} - ${num(ZOOM_TRANSITION_SCALE - 1)} * ${p}))`, `opacity:${p}`);
					break;
				case 'iris': {
					const radius = 0.5 * Math.hypot(W, H) + soft;
					inParts.push(`clip-path:circle(max(0px, calc(${p} * ${num(radius)}px - ${num(soft / 2)}px)) at 50% 50%)`);
					break;
				}
				case 'cube3d':
					inParts.push(`transform:perspective(${num(D)}px) translateZ(${num(-W / 2)}px) rotateY(calc(90deg - 90deg * ${p})) translateZ(${num(W / 2)}px)`, `filter:${shade(`calc(90deg - 90deg * ${p})`)}`);
					break;
				case 'flip3d':
					inParts.push(`transform:perspective(${num(D)}px) rotateY(calc(180deg - 180deg * ${p}))`, 'backface-visibility:hidden', `filter:${shade(`calc(180deg - 180deg * ${p})`)}`);
					break;
			}
		}
		const outParts: string[] = [];
		const outgoing = next?.transition;
		if (next && outgoing) {
			const p = `var(--cf-t${next.index})`;
			const kind = editableTransitionSupported(outgoing) ? outgoing.kind : 'crossfade';
			switch (kind) {
				case 'slide': {
					const direction = (outgoing as { direction: string }).direction;
					if (direction !== 'diagonal') {
						const [dx, dy] = slideVector(direction);
						outParts.push(`transform:translate(calc(${p} * ${dx * 100}%), calc(${p} * ${dy * 100}%))`);
					}
					break;
				}
				case 'zoom':
					outParts.push(`transform:scale(calc(1 + ${num(ZOOM_TRANSITION_SCALE - 1)} * ${p}))`);
					break;
				case 'cube3d':
					outParts.push(`transform:perspective(${num(D)}px) translateZ(${num(-W / 2)}px) rotateY(calc(-90deg * ${p})) translateZ(${num(W / 2)}px)`, `filter:${shade(`calc(90deg * ${p})`)}`);
					break;
				case 'flip3d':
					outParts.push(`transform:perspective(${num(D)}px) rotateY(calc(-180deg * ${p}))`, 'backface-visibility:hidden', `filter:${shade(`calc(180deg * ${p})`)}`);
					break;
				case 'door3d': {
					// Two copies of A, each clipped to one half and hinged on its frame edge (core transition3dGeometry: +x towards the viewer = CSS rotateY(-angle)).
					const hw = num(W / 2);
					const filter = `filter:${shade(`calc(90deg * ${p})`)}`;
					doors = [
						['clip-path:inset(0 50% 0 0)', `transform:perspective(${num(D)}px) translateX(-${hw}px) rotateY(calc(-90deg * ${p})) translateX(${hw}px)`, filter].join(';'),
						['clip-path:inset(0 0 0 50%)', `transform:perspective(${num(D)}px) translateX(${hw}px) rotateY(calc(90deg * ${p})) translateX(-${hw}px)`, filter].join(';')
					];
					break;
				}
			}
		}
		return { inStyle: inParts.join(';'), outStyle: outParts.join(';'), ...(overlay ? { overlay } : {}), ...(doors ? { doors } : {}) };
	}

	/** The camera element's style (core `layerCameraTransform`): static, or driven by `--cf-cx/cy/cw/ch` tweened between the camera keyframes scaled by `parallax`. */
	private cameraStyle(timing: SceneTiming, id: string, parallax = 1): string {
		const scene = timing.scene;
		const sw = scene.width ?? this.outWidth;
		const sh = scene.height ?? this.outHeight;
		const rect = scene.camera?.rect;
		const p = Number.isFinite(parallax) ? Math.max(0, Math.min(MAX_LAYER_PARALLAX, parallax)) : 1;
		if (rect && isAnimated(rect) && rect.keyframes.length > 1 && p !== 0) {
			const frames = rect.keyframes;
			const r0 = parallaxRect(sampleNormRect(rect, 0), p);
			const components = [
				['--cf-cx', 'x'],
				['--cf-cy', 'y'],
				['--cf-cw', 'w'],
				['--cf-ch', 'h']
			] as const;
			for (const [variable, key] of components) {
				this.register(variable);
				this.keyframes(
					id,
					variable,
					frames.map((frame) => ({
						atMs: frame.atMs,
						value: parallaxRect(frame.value, p)[key],
						...(frame.easing !== undefined ? { easing: frame.easing } : {})
					})),
					timing.startMs,
					r0[key]
				);
			}
			const W = this.outWidth;
			const H = this.outHeight;
			return `--cf-cx:${num(r0.x, 6)};--cf-cy:${num(r0.y, 6)};--cf-cw:${num(r0.w, 6)};--cf-ch:${num(r0.h, 6)};transform:translate(calc(var(--cf-cx) * ${num(-W)}px / var(--cf-cw)), calc(var(--cf-cy) * ${num(-H)}px / var(--cf-ch))) scale(calc(${num(W / sw, 6)} / var(--cf-cw)), calc(${num(H / sh, 6)} / var(--cf-ch)))`;
		}
		const r = rect ? sampleNormRect(rect, 0) : { x: 0, y: 0, w: 1, h: 1 };
		const c = layerCameraTransform(r, { width: sw, height: sh }, { width: this.outWidth, height: this.outHeight }, p);
		if (c.scaleX === 1 && c.scaleY === 1 && c.x === 0 && c.y === 0) return '';
		return `transform:matrix(${num(c.scaleX, 6)}, 0, 0, ${num(c.scaleY, 6)}, ${num(c.x)}, ${num(c.y)})`;
	}

	async scenes(): Promise<string> {
		const stacking = this.sceneStacking();
		const parts: string[] = [];
		for (const timing of this.timings) {
			const scene = timing.scene;
			const next = this.timings[timing.index + 1];
			const sceneId = this.ids.id('scene', scene.id);
			const transition = this.transitionCss(timing, next);
			if (timing.transition) {
				const variable = `--cf-t${timing.index}`;
				this.stageVars.push(`${variable}: 0`);
				const start = timing.startMs - timing.transitionMs;
				this.register(variable, true);
				this.tracks.tween('cf-stage', variable, start, start + timing.transitionMs, 0, 1, transitionEasing(timing.transition) as Easing | undefined, 0);
			}
			const visibleAtStart = timing.visibleStartMs <= 0;
			if (!visibleAtStart) this.visibility(sceneId, true, timing.visibleStartMs, false);
			if (next) this.visibility(sceneId, false, timing.endMs, visibleAtStart);
			const zIndex = stacking?.[timing.index];
			const inStyle = [transition.inStyle, visibleAtStart ? '' : 'visibility:hidden', zIndex === undefined ? '' : `z-index:${zIndex}`].filter(Boolean).join(';');
			let content: string;
			if (transition.doors) {
				// door3d out: the scene twice (the second copy's ids in their own namespace), one half each.
				const left = await this.sceneContent(timing);
				this.ids.namespace = 'door-';
				let right: string;
				try {
					right = await this.sceneContent(timing);
				} finally {
					this.ids.namespace = '';
				}
				content = `<div class="cf-scene-out" style="${transition.doors[0]}">${left}</div><div class="cf-scene-out" style="${transition.doors[1]}">${right}</div>`;
			} else {
				content = `<div class="cf-scene-out"${transition.outStyle ? ` style="${transition.outStyle}"` : ''}>${await this.sceneContent(timing)}</div>`;
			}
			parts.push(`      <div class="cf-scene" id="${sceneId}" data-cf-scene="${html(scene.id)}"${inStyle ? ` style="${inStyle}"` : ''}>${content}</div>`);
			// The fade_color overlay paints over both scenes (after the incoming one, at its stacking level).
			if (transition.overlay) parts.push(`      <div class="cf-fade" id="${this.ids.id('fade', scene.id)}" style="${transition.overlay}${zIndex === undefined ? '' : `;z-index:${zIndex}`}"></div>`);
		}
		return parts.join('\n');
	}

	/**
	 * `z-index` of each scene when a `door3d` transition needs the outgoing
	 * scene over the incoming one (else `undefined`: document order, the
	 * incoming scene on top). Only neighbours overlap in time, so each pair's
	 * order is enough.
	 */
	private sceneStacking(): number[] | undefined {
		if (!this.timings.some((timing) => timing.transition?.kind === 'door3d')) return undefined;
		const levels: number[] = [];
		for (const timing of this.timings) {
			const previous = levels[levels.length - 1];
			levels.push(previous === undefined ? 0 : timing.transition?.kind === 'door3d' ? previous - 1 : previous + 1);
		}
		const min = Math.min(...levels);
		return levels.map((level) => level - min);
	}

	/** The camera element of a scene with its background and layers. */
	private async sceneContent(timing: SceneTiming): Promise<string> {
		const scene = timing.scene;
		const camId = this.ids.id('cam', scene.id);
		const visibleLayers = scene.layers.filter((layer) => layer.visible && layer.role !== 'guide');
		const hasParallax = scene.camera !== undefined && visibleLayers.some((layer) => (layer.parallax ?? 1) !== 1);
		const camStyle = hasParallax ? '' : this.cameraStyle(timing, camId);
		const sceneSpan: Span = { start: timing.visibleStartMs, end: timing.endMs };
		const { masks } = this.sceneMeta(scene);
		let layers = '';
		for (const layer of visibleLayers) {
			let children = '';
			for (const node of layer.children) {
				if (!node.visible || node.type === 'audio' || masks.targets.has(node.id)) continue;
				children += await this.node(node, { timing, parentSpan: sceneSpan, parentWindow: { start: -Infinity, end: Infinity } });
			}
			const opacity = Math.min(1, Math.max(0, layer.opacity));
			if (hasParallax) {
				const layerElId = this.ids.id('layer', layer.id);
				const layerCamStyle = this.cameraStyle(timing, layerElId, layer.parallax ?? 1);
				const layerStyle = [opacity < 1 ? `opacity:${num(opacity)}` : '', layerCamStyle].filter(Boolean).join(';');
				layers += `<div class="cf-layer" id="${layerElId}" data-cf-layer="${html(layer.id)}"${layerStyle ? ` style="${layerStyle}"` : ''}>${children}</div>`;
			} else {
				layers += `<div class="cf-layer" data-cf-layer="${html(layer.id)}"${opacity < 1 ? ` style="opacity:${num(opacity)}"` : ''}>${children}</div>`;
			}
		}
		const background = scene.background ?? this.input.doc.background;
		return `<div class="cf-cam" id="${camId}" style="width:${num(scene.width ?? this.outWidth)}px;height:${num(scene.height ?? this.outHeight)}px${camStyle ? `;${camStyle}` : ''}"><div class="cf-bg" style="background:${cssColor(background)}"></div>${layers}</div>`;
	}
}

/** Effective normalised camera rect for a layer with parallax depth `parallax` (matches core `layerCameraTransform`). */
function parallaxRect(rect: { x: number; y: number; w: number; h: number }, parallax: number): { x: number; y: number; w: number; h: number } {
	const p = Number.isFinite(parallax) ? Math.max(0, Math.min(MAX_LAYER_PARALLAX, parallax)) : 1;
	if (p === 1) return rect;
	const cx = rect.x + rect.w / 2;
	const cy = rect.y + rect.h / 2;
	const effW = Math.max(1e-4, 1 + (rect.w - 1) * p);
	const effH = Math.max(1e-4, 1 + (rect.h - 1) * p);
	const effCx = 0.5 + (cx - 0.5) * p;
	const effCy = 0.5 + (cy - 0.5) * p;
	return { x: effCx - effW / 2, y: effCy - effH / 2, w: effW, h: effH };
}

/** The direction of a slide: B's top-left starts at `(dx, dy) * (p - 1)` of the frame (core `transitionPixel`). */
function slideVector(direction: string): [number, number] {
	switch (direction) {
		case 'left':
			return [1, 0];
		case 'right':
			return [-1, 0];
		case 'up':
			return [0, 1];
		case 'down':
			return [0, -1];
		default:
			return [1, 1];
	}
}

/** `a, b, c, d` of a Pixi transform (core `localMatrix` without the pivot and the position). */
function linearPart(rotation: number, skewX: number, skewY: number, scaleX: number, scaleY: number): [number, number, number, number] {
	const r = (rotation * Math.PI) / 180;
	const kx = (skewX * Math.PI) / 180;
	const ky = (skewY * Math.PI) / 180;
	return [Math.cos(r + ky) * scaleX, Math.sin(r + ky) * scaleX, -Math.sin(r - kx) * scaleY, Math.cos(r - kx) * scaleY];
}

/** CSS font declarations of a run: family, size, weight, style, colour, letter spacing and a line height that puts the baseline at `top + ascent`. */
function runFont(style: TextStyle, lineHeight: number): string {
	const parts = [
		`font-family:${fontFamilyCss(style.fontFamily).replace(/"/gu, '&quot;')}`,
		`font-size:${num(style.fontSize)}px`,
		`font-weight:${Math.round(style.fontWeight)}`,
		`line-height:${num(lineHeight)}px`,
		`color:${cssColor(style.fill)}`
	];
	if (style.italic) parts.push('font-style:italic');
	if (style.letterSpacing !== 0) parts.push(`letter-spacing:${num(style.letterSpacing)}px`);
	return parts.join(';');
}

/**
 * When each character of a typewriter text shows: a function from a UTF-16
 * end offset to the document ms it appears (core `typewriterCount`: the
 * count reaches `end` at `start + duration * end / length`; several
 * typewriter effects keep the smallest count, so the latest time wins), or
 * `null` without a typewriter effect.
 */
function typewriterReveal(node: TextNode, timing: SceneTiming): ((end: number) => number) | null {
	const effects = (node.effects ?? []).filter((effect) => effect.phase === 'in' && effect.preset === 'typewriter');
	if (effects.length === 0) return null;
	const windowStart = node.clip?.startMs ?? 0;
	const length = node.text.length;
	return (end) => {
		let at = -Infinity;
		for (const effect of effects) {
			const start = windowStart + (effect.delayMs ?? 0);
			const duration = effect.durationMs ?? 500;
			at = Math.max(at, duration > 0 && length > 0 ? start + (duration * end) / length : start);
		}
		return timing.startMs + at;
	};
}

function pathData(commands: readonly PathCommand[]): string {
	let out = '';
	for (const command of commands) {
		switch (command.type) {
			case 'M':
			case 'L':
				out += `${command.type}${num(command.x)} ${num(command.y)}`;
				break;
			case 'C':
				out += `C${num(command.x1)} ${num(command.y1)} ${num(command.x2)} ${num(command.y2)} ${num(command.x)} ${num(command.y)}`;
				break;
			case 'Q':
				out += `Q${num(command.x1)} ${num(command.y1)} ${num(command.x)} ${num(command.y)}`;
				break;
			case 'Z':
				out += 'Z';
				break;
		}
	}
	return out;
}

/** The fill outline of a mask target as path commands in its own px (ellipses and rounded corners as cubic arcs). */
function targetOutline(target: ShapeNode | PathNode): PathCommand[] {
	if (target.type === 'path') return parsePathData(target.d);
	const k = 0.5522847498;
	if (target.shape === 'ellipse') {
		const rx = target.width / 2;
		const ry = target.height / 2;
		const cx = rx;
		const cy = ry;
		return [
			{ type: 'M', x: cx + rx, y: cy },
			{ type: 'C', x1: cx + rx, y1: cy + k * ry, x2: cx + k * rx, y2: cy + ry, x: cx, y: cy + ry },
			{ type: 'C', x1: cx - k * rx, y1: cy + ry, x2: cx - rx, y2: cy + k * ry, x: cx - rx, y: cy },
			{ type: 'C', x1: cx - rx, y1: cy - k * ry, x2: cx - k * rx, y2: cy - ry, x: cx, y: cy - ry },
			{ type: 'C', x1: cx + k * rx, y1: cy - ry, x2: cx + rx, y2: cy - k * ry, x: cx + rx, y: cy },
			{ type: 'Z' }
		] as PathCommand[];
	}
	if (target.shape === 'rect') {
		const box = normalizedBox(target.width, target.height);
		const r = clampCornerRadius(target);
		const { x, y, width: w, height: h } = box;
		if (!(r > 0)) {
			return [
				{ type: 'M', x, y },
				{ type: 'L', x: x + w, y },
				{ type: 'L', x: x + w, y: y + h },
				{ type: 'L', x, y: y + h },
				{ type: 'Z' }
			] as PathCommand[];
		}
		const c = r * (1 - k);
		return [
			{ type: 'M', x: x + r, y },
			{ type: 'L', x: x + w - r, y },
			{ type: 'C', x1: x + w - c, y1: y, x2: x + w, y2: y + c, x: x + w, y: y + r },
			{ type: 'L', x: x + w, y: y + h - r },
			{ type: 'C', x1: x + w, y1: y + h - c, x2: x + w - c, y2: y + h, x: x + w - r, y: y + h },
			{ type: 'L', x: x + r, y: y + h },
			{ type: 'C', x1: x + c, y1: y + h, x2: x, y2: y + h - c, x, y: y + h - r },
			{ type: 'L', x, y: y + r },
			{ type: 'C', x1: x, y1: y + c, x2: x + c, y2: y, x: x + r, y },
			{ type: 'Z' }
		] as PathCommand[];
	}
	const vertices = shapeVertices(target.shape, target.width, target.height, target.points, target.innerRatio);
	const commands: PathCommand[] = [];
	for (let i = 0; i + 1 < vertices.length; i += 2) commands.push({ type: i === 0 ? 'M' : 'L', x: vertices[i] as number, y: vertices[i + 1] as number } as PathCommand);
	commands.push({ type: 'Z' } as PathCommand);
	return commands;
}

/** Path commands through an affine matrix (exact for lines and Béziers), as path data. */
function transformPath(commands: readonly PathCommand[], m: Matrix): string {
	const p = (x: number, y: number): string => {
		const point = applyMatrix(m, x, y);
		return `${num(point.x, 3)} ${num(point.y, 3)}`;
	};
	let out = '';
	for (const command of commands) {
		switch (command.type) {
			case 'M':
			case 'L':
				out += `${command.type}${p(command.x, command.y)}`;
				break;
			case 'C':
				out += `C${p(command.x1, command.y1)} ${p(command.x2, command.y2)} ${p(command.x, command.y)}`;
				break;
			case 'Q':
				out += `Q${p(command.x1, command.y1)} ${p(command.x, command.y)}`;
				break;
			case 'Z':
				out += 'Z';
				break;
		}
	}
	return out;
}

/** Add `style` to the outermost element of `markup` (which starts with `<div class="cf-n" id="…"`). */
function injectStyle(markup: string, style: string): string {
	const match = /^<div class="cf-n" id="[^"]*"( style="([^"]*)")?/u.exec(markup);
	if (!match) return markup;
	const head = match[0];
	const replaced = match[1] ? head.replace(match[1], ` style="${match[2]};${style}"`) : `${head} style="${style}"`;
	return replaced + markup.slice(head.length);
}

/**
 * The passes of a video node inside a scene-local window: one per loop of
 * its trimmed span (core `videoMediaTime`: media time = trim in + elapsed
 * × rate, wrapping when `loop`), each with its first media ms.
 */
export function videoPasses(node: VideoNode, window: Span, assetDurationMs: number | undefined): { startMs: number; endMs: number; mediaMs: number }[] {
	const clipStart = node.clip?.startMs ?? 0;
	const rate = Number.isFinite(node.playbackRate) && node.playbackRate > 0 ? node.playbackRate : 1;
	const trimIn = Math.max(0, Math.floor(node.trimInMs || 0));
	const duration = assetDurationMs !== undefined && Number.isFinite(assetDurationMs) ? Math.max(0, Math.floor(assetDurationMs)) : undefined;
	let endMs = node.trimOutMs !== undefined && node.trimOutMs > trimIn ? Math.floor(node.trimOutMs) : (duration ?? Infinity);
	if (duration !== undefined) endMs = Math.min(endMs, duration);
	const span = endMs - trimIn;
	const start = Math.max(window.start, 0);
	const end = window.end;
	const media = (localMs: number): number => trimIn + Math.floor(Math.max(0, localMs - clipStart) * rate + 1e-6);
	if (!node.loop || !(span > 0) || !Number.isFinite(span)) return [{ startMs: start, endMs: end, mediaMs: Math.min(media(start), Number.isFinite(endMs) ? Math.max(trimIn, endMs - 1) : media(start)) }];
	const passes: { startMs: number; endMs: number; mediaMs: number }[] = [];
	const passMs = span / rate;
	let k = Math.floor((start - clipStart) / passMs);
	for (let guard = 0; guard < 10_000; guard++, k++) {
		const passStart = Math.max(start, clipStart + k * passMs);
		const passEnd = Math.min(end, clipStart + (k + 1) * passMs);
		if (passStart >= end) break;
		if (passEnd > passStart) passes.push({ startMs: Math.round(passStart), endMs: Math.round(passEnd), mediaMs: trimIn + ((media(passStart) - trimIn) % span) });
	}
	return passes;
}

/**
 * Write the editable composition (`index.html`) of a prepared document:
 * scenes as stacked containers shown and hidden by their `visibility`
 * tracks, nodes as positioned DOM (see the package README for the mapping),
 * the animated values as Web Animations created paused by an inline script
 * (one `element.animate()` per element and property over the whole
 * document, `fill: "both"`; HyperFrames' Web Animations adapter seeks them,
 * so the root carries `data-no-timeline`: nothing registers in `window.__timelines`), the
 * `<audio>` elements of mode 1, `@font-face` rules for the document's font
 * files and `@property` rules for the animated custom properties. No
 * third-party script. The same input always gives the same text.
 */
export async function buildEditableComposition(input: EditableBuildInput): Promise<EditableBuildResult> {
	const doc = input.doc;
	const composition = new Composition(input);
	const scenes = await composition.scenes();
	const id = compositionId(doc);
	const W = num(doc.width);
	const H = num(doc.height);
	const seconds = sec(totalDurationMs(doc));
	const fonts = doc.fonts
		.map((font) => {
			const safe = familyName(font.family);
			const path = safe ? input.pathOf.get(font.assetId) : undefined;
			if (!path || !safe) return '';
			composition.usedPaths.add(path);
			const format = /\.woff2$/u.test(path) ? 'woff2' : /\.woff$/u.test(path) ? 'woff' : /\.otf$/u.test(path) ? 'opentype' : 'truetype';
			return `      @font-face { font-family: ${JSON.stringify(safe)}; src: url("${html(path)}") format("${format}"); font-weight: ${Math.round(font.weight)}; font-style: ${font.style}; font-display: block; }`;
		})
		.filter(Boolean);
	for (const spec of input.audio) composition.usedPaths.add(spec.src);
	const audio = input.audio.map((spec) => audioTag(spec)).join('\n');
	const background = cssColor(doc.background);
	const script = [
		'      // CanvasForge mode 2 (editable): Web Animations, created paused. HyperFrames seeks every',
		'      // animation of the page (document.getAnimations(), currentTime = document ms) for each frame.',
		...composition.tracks.script(totalDurationMs(doc)).map((line) => `      ${line}`)
	].join('\n');
	const properties = [...composition.registered].map(
		([name, inherits]) => `      @property ${name} { syntax: "<number>"; inherits: ${inherits ? 'true' : 'false'}; initial-value: 0; }`
	);
	const page = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=${W}, height=${H}" />
    <meta name="generator" content="CanvasForge exporter-hyperframes (mode 2, editable HTML + Web Animations)" />
    <title>${html(doc.title)}</title>
    <style>
${fonts.join('\n')}${fonts.length > 0 ? '\n' : ''}${properties.join('\n')}${properties.length > 0 ? '\n' : ''}      html,
      body {
        margin: 0;
        background: ${background};
      }
      #cf-root {
        position: relative;
        width: ${W}px;
        height: ${H}px;
        overflow: hidden;
        /* Opaque black behind the scenes, like the mode 1 canvas and the
           renderer's frame where a 3D transition leaves the frame uncovered. */
        background: #000;
      }
      #cf-stage {
        position: absolute;
        left: 0;
        top: 0;
        width: ${W}px;
        height: ${H}px;
        overflow: hidden;${composition.stageVars.map((entry) => `\n        ${entry};`).join('')}
      }
      .cf-scene,
      .cf-scene-out,
      .cf-fade {
        position: absolute;
        left: 0;
        top: 0;
        width: ${W}px;
        height: ${H}px;
      }
      .cf-scene-out {
        overflow: hidden;
      }
      /* Inside the camera (so blend modes reach it), and large enough to fill the frame at any camera rect. */
      .cf-bg {
        position: absolute;
        left: -100000px;
        top: -100000px;
        width: 200000px;
        height: 200000px;
      }
      .cf-fade {
        pointer-events: none;
      }
      .cf-cam {
        position: absolute;
        left: 0;
        top: 0;
        transform-origin: 0 0;
      }
      .cf-layer,
      .cf-n {
        position: absolute;
        left: 0;
        top: 0;
        transform-origin: 0 0;
      }
      .cf-c,
      .cf-fill,
      .cf-crop,
      .cf-media,
      .cf-run,
      .cf-vec {
        position: absolute;
        margin: 0;
        padding: 0;
        border: 0;
      }
      .cf-crop {
        overflow: hidden;
      }
      .cf-media {
        display: block;
        max-width: none;
      }
      .cf-run {
        white-space: pre;
      }
      .cf-vec {
        left: 0;
        top: 0;
        overflow: visible;
      }
    </style>
  </head>
  <body>
    <div id="cf-root" data-composition-id="${html(id)}" data-start="0" data-duration="${seconds}" data-width="${W}" data-height="${H}" data-fps="${num(input.fps)}" data-no-timeline>
      <svg class="cf-defs" width="0" height="0" aria-hidden="true" style="position:absolute"><defs>${composition.defs.join('')}</defs></svg>
      <div id="cf-stage">
${scenes}
      </div>
${audio}
    </div>
    <script>
${script}
    </script>
  </body>
</html>
`;
	return { html: page, usedPaths: composition.usedPaths, extraFiles: composition.extraFiles };
}

/** An `<audio>` element of the composition (mode 1's mapping, see `audioElements`). */
function audioTag(spec: AudioElementSpec): string {
	const attrs: string[] = [`id="${spec.id}"`, `src="${html(spec.src)}"`, `data-start="${num(spec.start, 6)}"`, `data-duration="${num(spec.duration, 6)}"`, `data-media-start="${num(spec.mediaStart, 6)}"`];
	if (spec.playbackRate !== 1) attrs.push(`data-playback-rate="${num(spec.playbackRate, 6)}"`);
	if (spec.lane) {
		attrs.push(`data-automation="${html(JSON.stringify({ version: 1, lanes: [{ target: 'volume', points: spec.lane }] }))}"`);
	} else {
		attrs.push(`data-volume="${num(spec.volume ?? 1, 6)}"`);
		if (spec.fadeIn > 0) attrs.push(`data-fade-in="${num(spec.fadeIn, 6)}"`);
		if (spec.fadeOut > 0) attrs.push(`data-fade-out="${num(spec.fadeOut, 6)}"`);
	}
	attrs.push(`data-cf-event="${html(spec.eventId)}"`, 'preload="auto"');
	return `      <audio ${attrs.join(' ')}></audio>`;
}
