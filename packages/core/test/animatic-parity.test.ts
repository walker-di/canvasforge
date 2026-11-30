/**
 * CF-103 acceptance: `resolveFrame` reproduces the timing of the Storyboard
 * animatic it replaces (`resolvePlaybackFrame` / `flattenTimeline` in the
 * Storyboard app's `animatic.ts`).
 *
 * The fixtures and expected values below were copied from that module's spec
 * (`animatic.spec.ts`, its `anime_ekonte` and `video_film` starter presets)
 * and from running the original implementation on the extra boundary cases.
 * Nothing is imported from the Storyboard app.
 *
 * Mapping from a storyboard panel list to a CFDocument:
 * - every panel becomes one scene with the same `durationMs`;
 * - a panel's `transition` plays over the tail of that panel into the next
 *   one, so it becomes the NEXT scene's `transitionIn`:
 *   crossfade -> crossfade, fade_black -> fade_color #000000,
 *   fade_white -> fade_color #ffffff, cut -> cut (its durationMs is dropped);
 * - `cameraMove { startRect, endRect, easing }` becomes `camera.rect`
 *   keyframes at 0 (start, with the easing) and at `durationMs` (end).
 *
 * Comparison of the animatic's `PlaybackFrame` with CanvasForge's `ResolvedFrame`:
 * - `active.index` -> `sceneIndex`;
 * - `localProgress` -> `localMs / scene.durationMs`;
 * - `rect` -> `cameraRect` (to 1e-6);
 * - `next` (the segment after the active one, or null on the last) ->
 *   `sceneIndex + 1` when that scene exists, else null. `ResolvedFrame` has
 *   no `next` field; inside a transition window `transition.toSceneIndex`
 *   must equal it;
 * - `transitionAlpha` -> `transition.progress`, or 0 when there is none
 *   (no animatic transition has easing, so both are linear);
 * - `transitionKind` is the kind of the transition the active panel leads
 *   into, reported even outside the window; CanvasForge reports the
 *   transition only inside the window, so outside it the kind is read from
 *   the next scene's `transitionIn` (a timed transition of 0 ms counts as a
 *   cut, as in the animatic).
 *
 * - the animatic's `formatTimecode(ms)` -> core `formatTimecode(ms, 'clock')`.
 *
 * Cases that cannot match because of a real semantic difference are kept as
 * `it.fails` with the reason; `resolveFrame` was not changed for them.
 */
import { describe, expect, it } from 'vitest';
import {
	formatTimecode,
	parseDocument,
	resolveFrame,
	resolveTimeline,
	type CFDocument,
	type Easing,
	type NormRect,
	type ResolvedFrame,
	type Scene,
	type Transition
} from '../src/index.js';
import { doc, scene } from './helpers.js';

type AnimaticTransitionKind = 'cut' | 'crossfade' | 'fade_black' | 'fade_white';

interface Panel {
	durationMs: number;
	transition: { kind: AnimaticTransitionKind; durationMs: number };
	cameraMove?: { startRect: NormRect; endRect: NormRect; easing: 'linear' | 'ease_in_out' };
}

/** Expected animatic output at one elapsed time. */
interface Expected {
	index: number;
	/** Index of the animatic's `next` segment, or null on the last panel. */
	next: number | null;
	localProgress: number;
	transitionKind: AnimaticTransitionKind;
	transitionAlpha: number;
	rect: NormRect;
}

const FULL: NormRect = { x: 0, y: 0, w: 1, h: 1 };
const CUT = { kind: 'cut', durationMs: 0 } as const;

function toTransition(panel: Panel): Transition {
	const { kind, durationMs } = panel.transition;
	if (kind === 'crossfade') return { kind: 'crossfade', durationMs };
	if (kind === 'fade_black') return { kind: 'fade_color', color: '#000000', durationMs };
	if (kind === 'fade_white') return { kind: 'fade_color', color: '#ffffff', durationMs };
	return { kind: 'cut' };
}

function toDocument(panels: readonly Panel[]): CFDocument {
	const scenes: Scene[] = panels.map((panel, index) => {
		const extra: Partial<Scene> = {};
		const previous = panels[index - 1];
		if (previous) extra.transitionIn = toTransition(previous);
		if (panel.cameraMove) {
			const easing: Easing = panel.cameraMove.easing;
			extra.camera = {
				rect: {
					keyframes: [
						{ atMs: 0, value: { ...panel.cameraMove.startRect }, easing },
						{ atMs: panel.durationMs, value: { ...panel.cameraMove.endRect } }
					]
				}
			};
		}
		return scene(`p${index}`, panel.durationMs, [], extra);
	});
	return doc(scenes);
}

function kindOf(transition: Transition | undefined): AnimaticTransitionKind {
	if (transition === undefined || transition.kind === 'cut' || transition.durationMs <= 0) return 'cut';
	if (transition.kind === 'fade_color') {
		if (transition.color === '#000000') return 'fade_black';
		if (transition.color === '#ffffff') return 'fade_white';
	}
	if (transition.kind === 'crossfade') return 'crossfade';
	throw new Error(`no animatic equivalent for ${transition.kind}`);
}

/** The animatic's view of a CanvasForge frame (see the mapping above). */
function asAnimatic(document: CFDocument, frame: ResolvedFrame): Expected {
	const active = document.scenes[frame.sceneIndex]!;
	const leadsInto = document.scenes[frame.sceneIndex + 1]?.transitionIn;
	return {
		index: frame.sceneIndex,
		next: frame.sceneIndex + 1 < document.scenes.length ? frame.sceneIndex + 1 : null,
		localProgress: frame.localMs / active.durationMs,
		transitionKind: frame.transition ? kindOf(frame.transition.transition) : kindOf(leadsInto),
		transitionAlpha: frame.transition?.progress ?? 0,
		rect: frame.cameraRect
	};
}

function expectParity(document: CFDocument, elapsedMs: number, expected: Expected): void {
	const frame = resolveFrame(document, elapsedMs);
	const actual = asAnimatic(document, frame);
	expect(actual.index).toBe(expected.index);
	expect(actual.next).toBe(expected.next);
	expect(actual.localProgress).toBeCloseTo(expected.localProgress, 12);
	expect(actual.transitionKind).toBe(expected.transitionKind);
	expect(actual.transitionAlpha).toBeCloseTo(expected.transitionAlpha, 12);
	for (const key of ['x', 'y', 'w', 'h'] as const) {
		expect(Math.abs(actual.rect[key] - expected.rect[key])).toBeLessThanOrEqual(1e-6);
	}
	if (frame.transition) expect(frame.transition.toSceneIndex).toBe(expected.next);
}

/** `anime_ekonte` starter preset: 3500 (pan), 1500, 2500 (dolly, crossfade 400 out), 2000. */
const ANIME: readonly Panel[] = [
	{
		durationMs: 3500,
		transition: CUT,
		cameraMove: { startRect: { x: 0, y: 0, w: 0.72, h: 1 }, endRect: { x: 0.28, y: 0, w: 0.72, h: 1 }, easing: 'ease_in_out' }
	},
	{ durationMs: 1500, transition: CUT },
	{
		durationMs: 2500,
		transition: { kind: 'crossfade', durationMs: 400 },
		cameraMove: {
			startRect: { x: 0.08, y: 0.08, w: 0.84, h: 0.84 },
			endRect: { x: 0.22, y: 0.16, w: 0.56, h: 0.56 },
			easing: 'ease_in_out'
		}
	},
	{ durationMs: 2000, transition: CUT }
];

/** `video_film` starter preset: 3000 (pan left), 2500, 2000 (fade_black 400 out of the LAST panel). */
const FILM: readonly Panel[] = [
	{
		durationMs: 3000,
		transition: CUT,
		cameraMove: {
			startRect: { x: 0.25, y: 0.05, w: 0.75, h: 0.9 },
			endRect: { x: 0, y: 0.05, w: 0.75, h: 0.9 },
			easing: 'ease_in_out'
		}
	},
	{ durationMs: 2500, transition: CUT },
	{ durationMs: 2000, transition: { kind: 'fade_black', durationMs: 400 } }
];

const RECT_A: NormRect = { x: 0, y: 0, w: 1, h: 1 };
const RECT_B: NormRect = { x: 0.2, y: 0.2, w: 0.6, h: 0.6 };
const LINEAR_MOVE: readonly Panel[] = [
	{ durationMs: 1000, transition: CUT, cameraMove: { startRect: RECT_A, endRect: RECT_B, easing: 'linear' } }
];
const EASED_MOVE: readonly Panel[] = [
	{ durationMs: 1000, transition: CUT, cameraMove: { startRect: RECT_A, endRect: RECT_B, easing: 'ease_in_out' } }
];
/** Transition longer than the outgoing panel: the window is clamped to the panel. */
const LONG_TRANSITION: readonly Panel[] = [
	{ durationMs: 1000, transition: { kind: 'crossfade', durationMs: 3000 } },
	{ durationMs: 1000, transition: CUT }
];
const FADE_WHITE: readonly Panel[] = [
	{ durationMs: 1000, transition: { kind: 'fade_white', durationMs: 200 } },
	{ durationMs: 1000, transition: CUT }
];
const FADE_BLACK_INTERIOR: readonly Panel[] = [
	{ durationMs: 1000, transition: { kind: 'fade_black', durationMs: 400 } },
	{ durationMs: 1000, transition: CUT }
];
const ZERO_CROSSFADE: readonly Panel[] = [
	{ durationMs: 1000, transition: { kind: 'crossfade', durationMs: 0 } },
	{ durationMs: 1000, transition: CUT }
];
const CUT_WITH_DURATION: readonly Panel[] = [
	{ durationMs: 1000, transition: { kind: 'cut', durationMs: 500 } },
	{ durationMs: 1000, transition: CUT }
];
/** The spec's clamping case: `video_film` with its panels replaced by one empty 1500 ms panel. */
const SINGLE: readonly Panel[] = [{ durationMs: 1500, transition: CUT }];

interface Row {
	name: string;
	panels: readonly Panel[];
	elapsedMs: number;
	expected: Expected;
	/** Set when the case cannot match: why. The row runs as `it.fails`. */
	differs?: string;
}

function row(
	name: string,
	panels: readonly Panel[],
	elapsedMs: number,
	index: number,
	localProgress: number,
	transitionKind: AnimaticTransitionKind,
	transitionAlpha: number,
	rect: NormRect,
	differs?: string
): Row {
	const next = index + 1 < panels.length ? index + 1 : null;
	const result: Row = { name, panels, elapsedMs, expected: { index, next, localProgress, transitionKind, transitionAlpha, rect } };
	if (differs !== undefined) result.differs = differs;
	return result;
}

const LAST_PANEL_TRANSITION =
	'the animatic plays a transition out of the LAST panel (fade to black at the very end); a CanvasForge transition is ' +
	'a transitionIn of an incoming scene, so the last scene cannot fade out. An end fade must be authored as an effect or ' +
	'a closing scene.';
const NON_FINITE =
	'the animatic maps any non-finite elapsed time (NaN, +Infinity) to 0; resolveFrame clamps +Infinity to the end and ' +
	'propagates NaN (callers must pass finite times, e.g. from frameToMs).';

const ROWS: Row[] = [
	// anime_ekonte: spec cases.
	row('anime: cut 3 midpoint (spec)', ANIME, 6250, 2, 0.5, 'crossfade', 0, { x: 0.15, y: 0.12, w: 0.7, h: 0.7 }),
	row('anime: cut 3 crossfade half way (spec)', ANIME, 7300, 2, 0.92, 'crossfade', 0.5, {
		x: 0.218208,
		y: 0.158976,
		w: 0.563584,
		h: 0.563584
	}),
	// anime_ekonte: camera interpolation and boundaries.
	row('anime: start', ANIME, 0, 0, 0, 'cut', 0, { x: 0, y: 0, w: 0.72, h: 1 }),
	row('anime: pan at 1/4 (eased 0.125)', ANIME, 875, 0, 0.25, 'cut', 0, { x: 0.035, y: 0, w: 0.72, h: 1 }),
	row('anime: pan at 1/2', ANIME, 1750, 0, 0.5, 'cut', 0, { x: 0.14, y: 0, w: 0.72, h: 1 }),
	row('anime: last ms of cut 1', ANIME, 3499, 0, 3499 / 3500, 'cut', 0, { x: 0.2799999542857143, y: 0, w: 0.72, h: 1 }),
	row('anime: boundary 3500 belongs to cut 2', ANIME, 3500, 1, 0, 'cut', 0, FULL),
	row('anime: last ms of cut 2', ANIME, 4999, 1, 1499 / 1500, 'cut', 0, FULL),
	row('anime: boundary 5000 belongs to cut 3', ANIME, 5000, 2, 0, 'crossfade', 0, { x: 0.08, y: 0.08, w: 0.84, h: 0.84 }),
	row('anime: 1 ms before the crossfade window', ANIME, 7099, 2, 0.8396, 'crossfade', 0, {
		x: 0.2127961152,
		y: 0.1558834944,
		w: 0.5744077696,
		h: 0.5744077696
	}),
	row('anime: crossfade window start (alpha 0)', ANIME, 7100, 2, 0.84, 'crossfade', 0, {
		x: 0.212832,
		y: 0.155904,
		w: 0.574336,
		h: 0.574336
	}),
	row('anime: crossfade 3/4', ANIME, 7400, 2, 0.96, 'crossfade', 0.75, { x: 0.219552, y: 0.159744, w: 0.560896, h: 0.560896 }),
	row('anime: last ms of the crossfade', ANIME, 7499, 2, 0.9996, 'crossfade', 0.9975, {
		x: 0.2199999552,
		y: 0.1599999744,
		w: 0.5600000896,
		h: 0.5600000896
	}),
	row('anime: boundary 7500 belongs to cut 4, transition over', ANIME, 7500, 3, 0, 'cut', 0, FULL),
	row('anime: final instant belongs to the last cut', ANIME, 9500, 3, 1, 'cut', 0, FULL),
	// anime_ekonte: clamping.
	row('anime: negative time clamps to 0', ANIME, -100, 0, 0, 'cut', 0, { x: 0, y: 0, w: 0.72, h: 1 }),
	row('anime: time past the end clamps to the end', ANIME, 99_999, 3, 1, 'cut', 0, FULL),
	row('anime: -Infinity clamps to 0', ANIME, Number.NEGATIVE_INFINITY, 0, 0, 'cut', 0, { x: 0, y: 0, w: 0.72, h: 1 }),
	row('anime: NaN', ANIME, Number.NaN, 0, 0, 'cut', 0, { x: 0, y: 0, w: 0.72, h: 1 }, NON_FINITE),
	row('anime: +Infinity', ANIME, Number.POSITIVE_INFINITY, 0, 0, 'cut', 0, { x: 0, y: 0, w: 0.72, h: 1 }, NON_FINITE),
	// video_film.
	row('film: start', FILM, 0, 0, 0, 'cut', 0, { x: 0.25, y: 0.05, w: 0.75, h: 0.9 }),
	row('film: pan left at 1/4', FILM, 750, 0, 0.25, 'cut', 0, { x: 0.21875, y: 0.05, w: 0.75, h: 0.9 }),
	row('film: pan left at 1/2', FILM, 1500, 0, 0.5, 'cut', 0, { x: 0.125, y: 0.05, w: 0.75, h: 0.9 }),
	row('film: last ms of cut 1', FILM, 2999, 0, 2999 / 3000, 'cut', 0, { x: 5.555555554481728e-8, y: 0.05, w: 0.75, h: 0.9 }),
	row('film: boundary 3000 belongs to cut 2', FILM, 3000, 1, 0, 'cut', 0, FULL),
	row('film: last cut start', FILM, 5500, 2, 0, 'fade_black', 0, FULL, LAST_PANEL_TRANSITION),
	row('film: last cut fade window start', FILM, 7100, 2, 0.8, 'fade_black', 0, FULL, LAST_PANEL_TRANSITION),
	row('film: last cut fade half way', FILM, 7300, 2, 0.9, 'fade_black', 0.5, FULL, LAST_PANEL_TRANSITION),
	row('film: final instant, fully faded', FILM, 7500, 2, 1, 'fade_black', 1, FULL, LAST_PANEL_TRANSITION),
	// lerpNormRect spec cases as camera moves (single 1000 ms panel, so t = 1000 is the final instant).
	row('linear move t=0', LINEAR_MOVE, 0, 0, 0, 'cut', 0, RECT_A),
	row('linear move t=0.25', LINEAR_MOVE, 250, 0, 0.25, 'cut', 0, { x: 0.05, y: 0.05, w: 0.9, h: 0.9 }),
	row('linear move t=0.5 (spec)', LINEAR_MOVE, 500, 0, 0.5, 'cut', 0, { x: 0.1, y: 0.1, w: 0.8, h: 0.8 }),
	row('linear move t=1 (spec)', LINEAR_MOVE, 1000, 0, 1, 'cut', 0, RECT_B),
	row('ease_in_out move t=0', EASED_MOVE, 0, 0, 0, 'cut', 0, RECT_A),
	row('ease_in_out move t=0.25 (spec, eased 0.125)', EASED_MOVE, 250, 0, 0.25, 'cut', 0, { x: 0.025, y: 0.025, w: 0.95, h: 0.95 }),
	row('ease_in_out move t=0.5 (spec)', EASED_MOVE, 500, 0, 0.5, 'cut', 0, { x: 0.1, y: 0.1, w: 0.8, h: 0.8 }),
	row('ease_in_out move t=0.75', EASED_MOVE, 750, 0, 0.75, 'cut', 0, { x: 0.175, y: 0.175, w: 0.65, h: 0.65 }),
	row('ease_in_out move t=1', EASED_MOVE, 1000, 0, 1, 'cut', 0, RECT_B),
	// Transition window clamping and kinds.
	row('transition longer than the panel: window starts at panel start', LONG_TRANSITION, 0, 0, 0, 'crossfade', 0, FULL),
	row('transition longer than the panel: half way', LONG_TRANSITION, 500, 0, 0.5, 'crossfade', 0.5, FULL),
	row('transition longer than the panel: last ms', LONG_TRANSITION, 999, 0, 0.999, 'crossfade', 0.999, FULL),
	row('transition longer than the panel: next panel', LONG_TRANSITION, 1000, 1, 0, 'cut', 0, FULL),
	row('fade_white: before the window', FADE_WHITE, 799, 0, 0.799, 'fade_white', 0, FULL),
	row('fade_white: window start', FADE_WHITE, 800, 0, 0.8, 'fade_white', 0, FULL),
	row('fade_white: half way', FADE_WHITE, 900, 0, 0.9, 'fade_white', 0.5, FULL),
	row('fade_white: next panel', FADE_WHITE, 1000, 1, 0, 'cut', 0, FULL),
	row('fade_black between panels: before the window', FADE_BLACK_INTERIOR, 600, 0, 0.6, 'fade_black', 0, FULL),
	row('fade_black between panels: half way', FADE_BLACK_INTERIOR, 800, 0, 0.8, 'fade_black', 0.5, FULL),
	row('a 0 ms crossfade is a cut', ZERO_CROSSFADE, 999, 0, 0.999, 'cut', 0, FULL),
	row('a cut with a duration is still a cut', CUT_WITH_DURATION, 800, 0, 0.8, 'cut', 0, FULL),
	// Spec clamping case.
	row('single panel: negative time (spec)', SINGLE, -100, 0, 0, 'cut', 0, FULL),
	row('single panel: past the end (spec)', SINGLE, 99_999, 0, 1, 'cut', 0, FULL)
];

describe('animatic parity: fixtures are valid CanvasForge documents', () => {
	it.each([
		['anime', ANIME],
		['film', FILM],
		['linear', LINEAR_MOVE],
		['eased', EASED_MOVE],
		['long', LONG_TRANSITION],
		['white', FADE_WHITE],
		['black', FADE_BLACK_INTERIOR],
		['zero', ZERO_CROSSFADE],
		['cut', CUT_WITH_DURATION],
		['single', SINGLE]
	])('%s', (_name, panels) => {
		const result = parseDocument(toDocument(panels));
		expect(result.ok ? [] : result.issues).toEqual([]);
	});
});

describe('animatic parity: flattenTimeline', () => {
	it('video_film segments (spec)', () => {
		const segments = resolveTimeline(toDocument(FILM)).map(({ index, startMs, endMs, durationMs }) => ({
			index,
			startMs,
			endMs,
			durationMs
		}));
		expect(segments).toEqual([
			{ index: 0, startMs: 0, endMs: 3000, durationMs: 3000 },
			{ index: 1, startMs: 3000, endMs: 5500, durationMs: 2500 },
			{ index: 2, startMs: 5500, endMs: 7500, durationMs: 2000 }
		]);
	});

	it('anime_ekonte segments', () => {
		expect(resolveTimeline(toDocument(ANIME)).map(({ startMs, endMs }) => [startMs, endMs])).toEqual([
			[0, 3500],
			[3500, 5000],
			[5000, 7500],
			[7500, 9500]
		]);
	});

	// The animatic replaces a non-finite or non-positive panel duration with 200 ms. CanvasForge
	// never sees such a document: parseDocument rejects durations below MIN_SCENE_DURATION_MS, and
	// resolveFrame trusts its input, so a 0 ms scene takes no time instead of 200 ms.
	it.fails('a 0 ms panel counts as 200 ms', () => {
		const document = toDocument([
			{ durationMs: 1000, transition: CUT },
			{ durationMs: 1000, transition: CUT }
		]);
		document.scenes[0]!.durationMs = 0;
		expect(parseDocument(document).ok).toBe(false);
		const frame = resolveFrame(document, 100);
		expect([frame.sceneIndex, frame.localMs]).toEqual([0, 100]);
	});
});

describe('animatic parity: resolvePlaybackFrame', () => {
	for (const entry of ROWS) {
		const run = () => expectParity(toDocument(entry.panels), entry.elapsedMs, entry.expected);
		if (entry.differs === undefined) it(entry.name, run);
		// Real semantic difference; see `differs` on the row.
		else it.fails(`${entry.name} [differs: ${entry.differs}]`, run);
	}

	// The animatic returns { active: null, rect: full } for an empty timeline. A CanvasForge document
	// always has at least one scene (the schema requires it), and resolveFrame throws without one.
	it.fails('an empty timeline resolves to a full-frame rect', () => {
		const frame = resolveFrame(doc([]), 500);
		expect(frame.cameraRect).toEqual(FULL);
	});
});

describe('animatic parity: next segment', () => {
	// The spec's `midFrame.next?.panel.id === segments[3].panel.id` at the cut 3 midpoint, outside
	// the transition window: CanvasForge has no `next` field, the next scene is sceneIndex + 1.
	it('cut 3 midpoint: next is cut 4 (spec)', () => {
		const document = toDocument(ANIME);
		const frame = resolveFrame(document, 6250);
		expect(frame.transition).toBeUndefined();
		expect(asAnimatic(document, frame).next).toBe(3);
		expect(document.scenes[3]!.id).toBe('p3');
	});

	it('inside the crossfade window the transition targets the next scene', () => {
		const frame = resolveFrame(toDocument(ANIME), 7300);
		expect(frame.transition?.toSceneIndex).toBe(3);
	});

	it('the last panel has no next', () => {
		const document = toDocument(ANIME);
		expect(asAnimatic(document, resolveFrame(document, 8000)).next).toBeNull();
	});
});

describe('animatic parity: formatTimecode', () => {
	it.each([
		[0, '00:00.0'],
		[8500, '00:08.5'],
		[65_290, '01:05.2'],
		[-500, '00:00.0'],
		[99, '00:00.0'],
		[59_999, '00:59.9'],
		[3_600_000, '60:00.0'],
		[Number.NEGATIVE_INFINITY, '00:00.0'],
		[Number.POSITIVE_INFINITY, '00:00.0'],
		[Number.NaN, '00:00.0']
	])('%d ms -> %s', (ms, expected) => {
		expect(formatTimecode(ms, 'clock')).toBe(expected);
		expect(formatTimecode(ms)).toBe(expected);
	});
});
