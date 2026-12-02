import { isAnimated } from './animate.js';
import { chartValues } from './procedural/draw.js';
import { proceduralParam } from './procedural/params.js';
import { EFFECT_PHASE_PRESETS, effectSpans } from './scene/effects.js';
import { frameCount, frameToMs } from './time.js';
import type { Animatable, CFDocument, Ms, Node, Scene } from './types.js';

/**
 * Keyframed entrances count towards a poster time up to this share of the
 * scene at most (see {@link scenePosterMs}): a move that runs the whole
 * scene (a slow drift, a push-in) does not push the still to its end.
 */
export const POSTER_KEYFRAME_SHARE = 0.5;

const EPSILON = 1e-9;

/**
 * How a keyframe segment of a drawn property reads on a still: `in` makes the
 * node more visible (opacity up, blur down, a scale growing from 0), `out`
 * less (opacity down, blur up, a scale shrinking to 0), `move` neither.
 */
type SegmentKind = 'in' | 'out' | 'move';
type ValueKind = 'opacity' | 'blur' | 'scale' | 'move';

function segmentKind(kind: ValueKind, from: number, to: number): SegmentKind {
	if (kind === 'opacity') return to > from ? 'in' : 'out';
	if (kind === 'blur') return to < from ? 'in' : 'out';
	if (kind === 'scale') {
		if (Math.abs(to) <= EPSILON) return 'out';
		if (Math.abs(from) <= EPSILON) return 'in';
	}
	return 'move';
}

/**
 * The entrance and exit of a keyframed value (see {@link scenePosterMs}):
 * `settle` is when its entrance ends (`-Infinity` when it has none), `leave`
 * the last time it still holds its settled value before an exit starts
 * (`Infinity` when it never leaves).
 */
function keyframeBounds(value: Animatable<number> | undefined, kind: ValueKind): { settle: number; leave: number } {
	let settle = Number.NEGATIVE_INFINITY;
	let leave = Number.POSITIVE_INFINITY;
	if (value === undefined || !isAnimated(value)) return { settle, leave };
	const frames = value.keyframes.filter((frame) => Number.isFinite(frame.atMs) && Number.isFinite(frame.value));
	// Whether the first run of `move` segments has started, and whether it is still going (no hold since).
	let moved = false;
	let running = false;
	for (let index = 0; index + 1 < frames.length; index++) {
		const from = frames[index]!;
		const to = frames[index + 1]!;
		const delta = to.value - from.value;
		if (Math.abs(delta) <= EPSILON) {
			running = false;
			continue;
		}
		const segment = segmentKind(kind, from.value, to.value);
		if (segment === 'out') {
			leave = from.atMs;
			break;
		}
		if (segment === 'in') {
			settle = to.atMs;
			continue;
		}
		// The first run of moves enters, turns included (an overshoot settling back, a sway); moving again after a hold
		// leaves the settled state (a slide off, a spin away).
		if (!moved || running) {
			moved = true;
			running = true;
			settle = to.atMs;
			continue;
		}
		leave = from.atMs;
		break;
	}
	return { settle, leave };
}

/** The keyframable drawn properties of a node (transform, opacity, blur strength, 3D rotation), with how each reads on a still. */
function keyframedValues(node: Node): [Animatable<number> | undefined, ValueKind][] {
	const t = node.transform;
	const values: [Animatable<number> | undefined, ValueKind][] = [
		[t.x, 'move'],
		[t.y, 'move'],
		[t.scaleX, 'scale'],
		[t.scaleY, 'scale'],
		[t.rotation, 'move'],
		[t.skewX, 'move'],
		[t.skewY, 'move'],
		[node.opacity, 'opacity']
	];
	for (const filter of node.filters ?? []) if (filter.type === 'blur') values.push([filter.strength, 'blur']);
	if (node.type === 'model3d') values.push([node.rotX, 'move'], [node.rotY, 'move'], [node.rotZ, 'move']);
	return values;
}

/** When a procedural node's own intro ends, ms after its clip start: the bar chart's grow-in (all bars). Particles and spectra draw a full field from their first frame. */
function proceduralIntroMs(node: Node): number {
	if (node.type !== 'procedural' || node.preset !== 'bar-chart') return 0;
	const grow = Number(proceduralParam(node, 'growMs'));
	if (!(grow > 0)) return 0;
	const stagger = Math.max(0, Number(proceduralParam(node, 'staggerMs')) || 0);
	return grow + stagger * Math.max(0, chartValues(node).length - 1);
}

interface PosterContext {
	scene: Scene;
	fps: CFDocument['fps'];
	/** The poster's upper bound before nodes leave: the outgoing transition's start or the last frame. */
	hi: number;
	keyframeCap: number;
	/** Latest time an entrance settles. */
	settle: number;
	/** Last time every counted node is still on screen as settled (before an `out` effect, a clip end or a keyframed exit). */
	leave: number;
	/** Whether anything enters (an `in` effect, a growing chart, a keyframed entrance, a later clip window). */
	enters: boolean;
	/** Mask targets of counted nodes, by id. */
	maskTargets: Set<string>;
}

/** A node's clip window inside its groups' window, scene-local `[start, end)`. */
function clipWindow(node: Node, parentStart: number, parentEnd: number): [number, number] {
	const clip = node.clip;
	if (!clip) return [parentStart, parentEnd];
	return [Math.max(parentStart, clip.startMs), Math.min(parentEnd, clip.startMs + clip.durationMs)];
}

/** Where a node sits in its scene: its groups' clip window and whether they are all visible. */
interface NodePlace {
	node: Node;
	parentStart: number;
	parentEnd: number;
	parentsVisible: boolean;
}

/** Every node of the scene (all layers, hidden and guide ones included), by id. */
function indexScene(scene: Scene): Map<string, NodePlace> {
	const places = new Map<string, NodePlace>();
	const walk = (nodes: readonly Node[], parentStart: number, parentEnd: number, parentsVisible: boolean): void => {
		for (const node of nodes) {
			places.set(node.id, { node, parentStart, parentEnd, parentsVisible });
			if (node.type === 'group') {
				const [start, end] = clipWindow(node, parentStart, parentEnd);
				walk(node.children, start, end, parentsVisible && node.visible);
			}
		}
	};
	for (const layer of scene.layers) walk(layer.children, 0, Number.POSITIVE_INFINITY, true);
	return places;
}

function visitNode(node: Node, parentStart: number, parentEnd: number, ctx: PosterContext, children: boolean): void {
	// Hidden nodes and audio (never drawn) do not count.
	if (!node.visible || node.type === 'audio') return;
	const [start, end] = clipWindow(node, parentStart, parentEnd);
	if (!(end > start)) return;
	// Nodes that first appear once the scene is leaving (its outgoing transition or last frame) are not on the poster.
	if (start > ctx.hi) return;
	if (start > 0) {
		ctx.enters = true;
		ctx.settle = Math.max(ctx.settle, start);
	}
	// A clip window that ends inside the scene is an exit: the node is drawn up to the last frame before its end.
	if (end < ctx.scene.durationMs) ctx.leave = Math.min(ctx.leave, frameToMs(Math.ceil((end * ctx.fps) / 1000 - EPSILON) - 1, ctx.fps));
	for (const span of effectSpans(node, ctx.scene.durationMs)) {
		if (!(EFFECT_PHASE_PRESETS[span.phase] as readonly string[]).includes(span.preset)) continue;
		if (span.phase === 'in') {
			if (span.preset === 'typewriter' && node.type !== 'text') continue;
			ctx.enters = true;
			ctx.settle = Math.max(ctx.settle, span.endMs);
		} else if (span.phase === 'out') {
			ctx.leave = Math.min(ctx.leave, span.startMs);
		}
	}
	for (const [value, kind] of keyframedValues(node)) {
		const keyed = keyframeBounds(value, kind);
		if (keyed.settle > 0) {
			ctx.enters = true;
			ctx.settle = Math.max(ctx.settle, Math.min(keyed.settle, ctx.keyframeCap));
		}
		ctx.leave = Math.min(ctx.leave, keyed.leave);
	}
	const intro = proceduralIntroMs(node);
	if (intro > 0) {
		ctx.enters = true;
		ctx.settle = Math.max(ctx.settle, start + intro);
	}
	if (node.mask) ctx.maskTargets.add(node.mask.nodeId);
	if (children && node.type === 'group') for (const child of node.children) visitNode(child, start, end, ctx, true);
}

/**
 * A representative still time of a scene, scene-local ms: the poster frame
 * PDF pages are drawn at (exporter-pdf `toPDF`, `editor.export.pdf`).
 *
 * Pass the document as it is drawn: resolve a template first (core
 * `resolveTemplate` / `applyTemplateVariables`), since procedural params can
 * be placeholders (a bar chart whose `values` are bound to a variable has as
 * many bars, and so as long a grow-in, as the variable's value).
 *
 * It is the earliest frame at which every entrance has settled, over the
 * visible, drawn nodes (audio never counts) of the scene's visible, non-guide
 * layers (groups' children included) and the mask targets of those nodes,
 * wherever they sit (a target masks from a hidden or guide layer too, core
 * `NodeMask`):
 *
 * - `in` effects (`fade`, `slide_up`, `zoom`, `spin`, `bounce`, a text's
 *   `typewriter`): their end, delay and clip window included (core
 *   `effectSpans`);
 * - clip windows that start later: the node's clip start, so it is drawn;
 *   a node whose window starts after the poster's upper bound (below) is
 *   left out, as it belongs to the scene's exit;
 * - procedural nodes: a bar chart's grow-in (`growMs` plus `staggerMs` per
 *   further bar, from the clip start). Particles and spectra need no wait:
 *   particles start part-way through their lives, so the field is full from
 *   the first frame, and spectrum levels never fall below `minLevel` (and
 *   are above 0 at every time);
 * - keyframed entrances of the drawn properties (transform, opacity, blur
 *   strength, 3D rotation), counted up to {@link POSTER_KEYFRAME_SHARE} of
 *   the scene, so a move over the whole scene settles at its midpoint. A
 *   value's entrance is its keyframes before its first exit: opacity rising,
 *   blur falling and a scale growing from 0 enter; for other values (and a
 *   scale between non-zero values) the first run of moving keyframes (up to
 *   a hold) enters. The scene camera does not count: it frames the scene, any
 *   time is a valid framing.
 *
 * `loop` effects never count (every phase is a valid still). The incoming
 * transition (`transitionIn`, D6) does not shift the result: it plays over
 * the tail of the previous scene while this scene is held at its local 0,
 * so this scene's local time starts when it has fully arrived.
 *
 * The result is clamped to the poster's upper bound, the last frame before
 * a counted node leaves or the scene does:
 *
 * - no later than the start of an `out` effect;
 * - before the end of a clip window that ends inside the scene (a node that
 *   cuts out);
 * - no later than the start of a keyframed exit: opacity falling, blur
 *   rising, a scale shrinking to 0, or another value moving again after a
 *   hold that followed its entrance;
 * - no later than the start of the outgoing transition (the next scene's
 *   `transitionIn` over this scene's last `min(transition.durationMs,
 *   durationMs)` ms) and the scene's last frame (`durationMs - 1 frame`).
 *
 * When an entrance would settle after that bound, the bound wins (the last
 * frame before anything leaves, where a late entrance may still be running).
 *
 * When nothing enters (no `in` effect, growing chart, keyframed entrance or
 * later clip window), the result is 0, the scene start: every static frame
 * draws the same pixels, and it is the frame a storyboard thumbnail shows.
 *
 * Times are snapped to the document's frame grid (`frameToMs`): settle
 * times round up to the next frame, the bound rounds down. Pure and
 * deterministic.
 *
 * @throws Error when `sceneId` is not a scene of `doc`.
 */
export function scenePosterMs(doc: CFDocument, sceneId: string): Ms {
	const index = doc.scenes.findIndex((scene) => scene.id === sceneId);
	const scene = doc.scenes[index];
	if (!scene) throw new Error(`scenePosterMs: scene "${sceneId}" is not in the document`);
	const fps = doc.fps;
	const duration = Math.max(0, scene.durationMs);
	const lastFrame = frameToMs(frameCount(duration, fps) - 1, fps);
	let hi = lastFrame;
	const outgoing = doc.scenes[index + 1]?.transitionIn;
	if (outgoing && outgoing.kind !== 'cut' && outgoing.durationMs > 0) hi = Math.min(hi, duration - Math.min(outgoing.durationMs, duration));
	hi = Math.max(0, hi);

	const ctx: PosterContext = {
		scene,
		fps,
		hi,
		keyframeCap: duration * POSTER_KEYFRAME_SHARE,
		settle: 0,
		leave: Number.POSITIVE_INFINITY,
		enters: false,
		maskTargets: new Set()
	};
	for (const layer of scene.layers) {
		if (!layer.visible || layer.role === 'guide') continue;
		for (const node of layer.children) visitNode(node, 0, Number.POSITIVE_INFINITY, ctx, true);
	}
	if (ctx.maskTargets.size > 0) {
		// Mask targets mask from any layer; their own and their groups' visibility and clip windows count.
		const places = indexScene(scene);
		for (const id of [...ctx.maskTargets].sort()) {
			const place = places.get(id);
			if (place?.parentsVisible) visitNode(place.node, place.parentStart, place.parentEnd, ctx, false);
		}
	}
	if (!ctx.enters) return 0;

	const toFrameUp = (ms: number): number => frameToMs(Math.ceil((ms * fps) / 1000 - EPSILON), fps);
	const toFrameDown = (ms: number): number => frameToMs(Math.floor((ms * fps) / 1000 + EPSILON), fps);
	const cap = Math.max(0, Math.min(hi, ctx.leave));
	let poster = toFrameUp(ctx.settle);
	if (poster > cap) poster = toFrameDown(cap);
	return Math.max(0, Math.min(poster, hi));
}
