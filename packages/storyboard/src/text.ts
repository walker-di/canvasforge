import { formatTimecode as formatClock, totalDurationMs, type CameraAngle, type CameraMoveType, type CFDocument, type Fps, type Ms, type ShotSize, type Transition } from '@canvasforge/core';
import { listCuts } from './cuts.js';
import { formatTimecode, type TimingMode } from './timing.js';

/** Column titles and document facts of {@link toShotListMarkdown}; override any of them to translate the sheet. */
export interface ShotListLabels {
	size: string;
	fps: string;
	cuts: string;
	totalDuration: string;
	cut: string;
	scene: string;
	duration: string;
	shot: string;
	angle: string;
	move: string;
	transition: string;
	action: string;
	dialogue: string;
	sound: string;
	notes: string;
	/** Prefixes inside the notes column. */
	telop: string;
	reuse: string;
	uxStage: string;
	uxEmotion: string;
	uxTouchpoint: string;
}

/** English {@link ShotListLabels}. */
export const SHOT_LIST_LABELS: Readonly<ShotListLabels> = Object.freeze({
	size: 'Size',
	fps: 'FPS',
	cuts: 'Cuts',
	totalDuration: 'Total duration',
	cut: 'Cut',
	scene: 'Scene',
	duration: 'Duration',
	shot: 'Shot',
	angle: 'Angle',
	move: 'Move',
	transition: 'Transition',
	action: 'Action',
	dialogue: 'Dialogue',
	sound: 'Sound',
	notes: 'Telop / notes',
	telop: 'Telop',
	reuse: 'Reuse',
	uxStage: 'Stage',
	uxEmotion: 'Emotion',
	uxTouchpoint: 'Touchpoint'
});

/** Options of {@link toShotListMarkdown}. */
export interface ShotListOptions {
	/** How durations are written. Default `seconds`. */
	timing?: TimingMode;
	/** Overrides of {@link SHOT_LIST_LABELS}. */
	labels?: Partial<ShotListLabels>;
}

const EMPTY_CELL = '—';

/** A Markdown table cell: pipes and backslashes escaped, line breaks as spaces, `—` when empty. */
export function markdownCell(value: string | undefined | null): string {
	const text = (value ?? '')
		.replace(/\\/gu, '\\\\')
		.replace(/\|/gu, '\\|')
		.replace(/\r?\n|\r/gu, ' ')
		.trim();
	return text === '' ? EMPTY_CELL : text;
}

/**
 * A transition as plain text: `crossfade 400 ms`, `slide left 700 ms`,
 * `fade_color #000000 500 ms`; `null` (no transition plays) is `—`.
 */
export function describeTransition(transition: Transition | null): string {
	if (!transition || transition.kind === 'cut') return EMPTY_CELL;
	if (transition.kind === 'slide' || transition.kind === 'wipe') return `${transition.kind} ${transition.direction} ${transition.durationMs} ms`;
	if (transition.kind === 'fade_color') return `fade_color ${transition.color} ${transition.durationMs} ms`;
	return `${transition.kind} ${transition.durationMs} ms`;
}

/**
 * The document as a Markdown shot list: a title, the canvas size, fps, cut
 * count and total duration, then one table row per cut (cut label, scene
 * name, duration, shot size, camera angle and move codes, the transition
 * into the cut, action, dialogue, sound, and a notes column with the telop,
 * the reuse flag and the UX fields). Durations follow `timing`; the total
 * also shows `MM:SS.d`. Deterministic: the same document gives the same text.
 * The text ends with a line break.
 */
export function toShotListMarkdown(doc: CFDocument, options: ShotListOptions = {}): string {
	const timing = options.timing ?? 'seconds';
	const l: ShotListLabels = { ...SHOT_LIST_LABELS, ...stripUndefined(options.labels) };
	const cuts = listCuts(doc);
	const total = totalDurationMs(doc);
	const lines = [
		`# ${doc.title.replace(/\s+/gu, ' ').trim() || 'Untitled'}`,
		'',
		`- **${l.size}:** ${doc.width} × ${doc.height}`,
		`- **${l.fps}:** ${doc.fps}`,
		`- **${l.cuts}:** ${cuts.length}`,
		`- **${l.totalDuration}:** ${formatTimecode(total, doc.fps, timing)} (${formatClock(total, 'clock', doc.fps)})`,
		'',
		`| ${[l.cut, l.scene, l.duration, l.shot, l.angle, l.move, l.transition, l.action, l.dialogue, l.sound, l.notes].map(markdownCell).join(' | ')} |`,
		`|${' --- |'.repeat(11)}`
	];
	for (const cut of cuts) {
		const meta = cut.meta;
		const notes = [
			meta.telop.trim() ? `${l.telop}: ${meta.telop}` : '',
			meta.reuse ? l.reuse : '',
			meta.ux?.stage?.trim() ? `${l.uxStage}: ${meta.ux.stage}` : '',
			meta.ux?.emotion?.trim() ? `${l.uxEmotion}: ${meta.ux.emotion}` : '',
			meta.ux?.touchpoint?.trim() ? `${l.uxTouchpoint}: ${meta.ux.touchpoint}` : ''
		]
			.filter(Boolean)
			.join('; ');
		const cells = [
			cut.label,
			cut.name,
			formatTimecode(cut.durationMs, doc.fps, timing),
			meta.shotSize,
			meta.cameraAngle,
			meta.cameraMove,
			describeTransition(cut.transitionIn),
			meta.action,
			meta.dialogue,
			meta.sound,
			notes
		];
		lines.push(`| ${cells.map(markdownCell).join(' | ')} |`);
	}
	lines.push('');
	return lines.join('\n');
}

function stripUndefined<T extends object>(value: Partial<T> | undefined): Partial<T> {
	const out: Partial<T> = {};
	for (const [key, item] of Object.entries(value ?? {})) if (item !== undefined) (out as Record<string, unknown>)[key] = item;
	return out;
}

/** One cut of a {@link BeatSheet}. */
export interface Beat {
	index: number;
	sceneId: string;
	sceneName: string;
	/** The cut label (cut number, or the 1-based position). */
	cut: string;
	startMs: Ms;
	endMs: Ms;
	durationMs: Ms;
	/** The transition into this cut that plays, or `null` (first cut, `cut`, 0 ms). */
	transition: Exclude<Transition, { kind: 'cut' }> | null;
	/** Document time span of that transition (D6: the tail of the previous cut), or `null`. */
	transitionWindow: { startMs: Ms; endMs: Ms } | null;
	shotSize: ShotSize | null;
	cameraAngle: CameraAngle | null;
	cameraMove: CameraMoveType | null;
	action: string;
	dialogue: string;
	sound: string;
	telop: string;
	reuse: boolean;
	ux: { stage: string | null; emotion: string | null; touchpoint: string | null };
}

/** A structured, JSON-ready beat sheet for animatic and video-generation pipelines (see {@link toBeatSheet}). */
export interface BeatSheet {
	/** Version of this format. */
	schemaVersion: 1;
	documentId: string;
	title: string;
	fps: Fps;
	width: number;
	height: number;
	totalDurationMs: Ms;
	beats: Beat[];
}

/**
 * The document as a beat sheet: one {@link Beat} per scene with its timing
 * (D5/D6: scenes end to end, a transition overlaps the tail of the previous
 * scene and never changes the total) and its storyboard fields, missing
 * optional fields as `null`. Plain data: `JSON.stringify` it to save it. Pure.
 */
export function toBeatSheet(doc: CFDocument): BeatSheet {
	const cuts = listCuts(doc);
	return {
		schemaVersion: 1,
		documentId: doc.id,
		title: doc.title,
		fps: doc.fps,
		width: doc.width,
		height: doc.height,
		totalDurationMs: totalDurationMs(doc),
		beats: cuts.map((cut) => {
			const meta = cut.meta;
			const previous = cuts[cut.index - 1];
			const windowMs = cut.transitionIn && previous ? Math.min(cut.transitionIn.durationMs, previous.durationMs) : 0;
			return {
				index: cut.index,
				sceneId: cut.sceneId,
				sceneName: cut.name,
				cut: cut.label,
				startMs: cut.startMs,
				endMs: cut.endMs,
				durationMs: cut.durationMs,
				transition: cut.transitionIn ? (JSON.parse(JSON.stringify(cut.transitionIn)) as Exclude<Transition, { kind: 'cut' }>) : null,
				transitionWindow: windowMs > 0 ? { startMs: cut.startMs - windowMs, endMs: cut.startMs } : null,
				shotSize: meta.shotSize ?? null,
				cameraAngle: meta.cameraAngle ?? null,
				cameraMove: meta.cameraMove ?? null,
				action: meta.action,
				dialogue: meta.dialogue,
				sound: meta.sound,
				telop: meta.telop,
				reuse: meta.reuse === true,
				ux: { stage: meta.ux?.stage ?? null, emotion: meta.ux?.emotion ?? null, touchpoint: meta.ux?.touchpoint ?? null }
			};
		})
	};
}
