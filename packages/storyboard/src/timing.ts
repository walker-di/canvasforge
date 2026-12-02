import { MAX_SCENE_DURATION_MS, MIN_SCENE_DURATION_MS, type Fps, type Ms } from '@canvasforge/core';

/**
 * How a storyboard shows a duration:
 *
 * - `seconds`: decimal seconds with an `s` suffix, `3.5s` (two decimals when
 *   the hundredths are not zero, `3.25s`);
 * - `sec_frames`: whole seconds plus frames at the document fps, `3+12`, the
 *   notation of Japanese ekonte timing sheets.
 */
export type TimingMode = 'seconds' | 'sec_frames';

/** Every {@link TimingMode}. */
export const TIMING_MODES: readonly TimingMode[] = Object.freeze(['seconds', 'sec_frames']);

/**
 * A duration as a storyboard shows it (see {@link TimingMode}).
 *
 * A non-finite or negative time formats as zero. `sec_frames` rounds to the
 * nearest frame at `fps`; `seconds` rounds to the nearest hundredth.
 *
 * {@link parseDurationInput} reads every string this returns: for any
 * duration `ms` in the scene range, `parseDurationInput(formatTimecode(ms, fps, mode), fps)`
 * is `ms` rounded to a frame (`sec_frames`) or within 5 ms of it (`seconds`).
 */
export function formatTimecode(ms: Ms, fps: Fps, mode: TimingMode = 'seconds'): string {
	const safe = Number.isFinite(ms) ? Math.max(0, ms) : 0;
	if (mode === 'sec_frames') {
		const frames = Math.max(0, Math.round((safe * fps) / 1000));
		return `${Math.floor(frames / fps)}+${String(frames % fps).padStart(2, '0')}`;
	}
	const hundredths = Math.round(safe / 10);
	return hundredths % 10 === 0 ? `${(hundredths / 100).toFixed(1)}s` : `${(hundredths / 100).toFixed(2)}s`;
}

/** Clamp to the scene duration range of the schema (integer `MIN_SCENE_DURATION_MS`..`MAX_SCENE_DURATION_MS`). */
export function clampSceneDuration(ms: number): Ms {
	if (!Number.isFinite(ms)) return ms === Number.POSITIVE_INFINITY ? MAX_SCENE_DURATION_MS : MIN_SCENE_DURATION_MS;
	return Math.round(Math.min(MAX_SCENE_DURATION_MS, Math.max(MIN_SCENE_DURATION_MS, ms)));
}

const SEC_FRAMES = /^(\d+)\s*\+\s*(\d+)$/u;
const SECONDS = /^(\d+(?:[.,]\d*)?|[.,]\d+)\s*(?:s|sec|secs|seconds?|秒)?$/iu;
const MILLISECONDS = /^(\d+)\s*ms$/iu;
const CLOCK = /^(\d+):([0-5]?\d(?:[.,]\d*)?)$/u;

/**
 * Read a duration typed by a person, in any notation a storyboard shows:
 *
 * - seconds plus frames at `fps`: `3+12` (frames may exceed one second: `3+30` at 24 fps is 4.25 s);
 * - seconds: `3.5`, `3.5s`, `3,5` (decimal comma), `.5`, `12 sec`, `4秒`;
 * - milliseconds: `1500ms`;
 * - minutes and seconds: `1:05.2`, `01:05`.
 *
 * Surrounding white space is ignored. The result is clamped to the scene
 * duration range (200 ms to 10 min, see {@link clampSceneDuration}) and is an
 * integer, however many digits the input has (`99999999` reads as 10 min).
 * Returns `null` for an empty or unreadable string (negative numbers,
 * letters, two notations at once).
 */
export function parseDurationInput(raw: string, fps: Fps): Ms | null {
	if (typeof raw !== 'string') return null;
	const text = raw.trim();
	if (text === '') return null;
	const sf = SEC_FRAMES.exec(text);
	if (sf) {
		const frames = Number(sf[1]) * fps + Number(sf[2]);
		return clampSceneDuration(Math.round((frames * 1000) / fps));
	}
	const msMatch = MILLISECONDS.exec(text);
	if (msMatch) return clampSceneDuration(Number(msMatch[1]));
	const clock = CLOCK.exec(text);
	if (clock) {
		const seconds = Number(clock[1]) * 60 + Number(clock[2]!.replace(',', '.'));
		return clampSceneDuration(seconds * 1000);
	}
	const sec = SECONDS.exec(text);
	if (sec) {
		const seconds = Number(sec[1]!.replace(',', '.'));
		return clampSceneDuration(seconds * 1000);
	}
	return null;
}
