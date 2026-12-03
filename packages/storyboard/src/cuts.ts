import { resolveTimeline, type CFDocument, type Ms, type Scene, type StoryboardMeta, type Transition } from '@canvasforge/core';

/** A scene's storyboard fields with every required field present (empty strings when the scene has none). */
export function storyboardMeta(scene: Scene): StoryboardMeta {
	return scene.storyboard ? { ...scene.storyboard } : emptyStoryboardMeta();
}

/** Storyboard fields of a scene that has none yet: every text empty, no camera, not reused. */
export function emptyStoryboardMeta(cutNumber = ''): StoryboardMeta {
	return { cutNumber, action: '', dialogue: '', sound: '', telop: '' };
}

/**
 * The cut label a person reads: the scene's `storyboard.cutNumber` without
 * surrounding white space, or its 1-based position when it has none.
 */
export function cutLabel(scene: Scene, index: number): string {
	const number = scene.storyboard?.cutNumber.trim() ?? '';
	return number === '' ? String(index + 1) : number;
}

/**
 * The transition that plays into scene `index` (D6: over the tail of the
 * previous scene), or `null` for the first scene (nothing precedes it), a
 * `cut`, and a timed transition of 0 ms.
 */
export function incomingTransition(doc: CFDocument, index: number): Exclude<Transition, { kind: 'cut' }> | null {
	if (index <= 0) return null;
	const transition = doc.scenes[index]?.transitionIn;
	if (!transition || transition.kind === 'cut' || transition.durationMs <= 0) return null;
	return transition;
}

/** One scene of the document as a storyboard cut, with its place on the timeline. */
export interface Cut {
	/** Scene id. */
	readonly sceneId: string;
	/** Position in `doc.scenes` (0-based). */
	readonly index: number;
	/** Scene name as stored (may be empty). */
	readonly name: string;
	/** `storyboard.cutNumber` as stored, trimmed (empty when the scene has none). */
	readonly cutNumber: string;
	/** What to show: the cut number, or the 1-based position when there is none (see {@link cutLabel}). */
	readonly label: string;
	/** Document time where the scene starts (scenes are laid end to end, D6). */
	readonly startMs: Ms;
	/** Document time where it ends. */
	readonly endMs: Ms;
	readonly durationMs: Ms;
	/** The transition into this cut that actually plays (see {@link incomingTransition}). */
	readonly transitionIn: Exclude<Transition, { kind: 'cut' }> | null;
	/** Storyboard fields, never missing (see {@link storyboardMeta}). */
	readonly meta: StoryboardMeta;
	/** Whether the scene carries `storyboard` fields at all. */
	readonly hasMeta: boolean;
}

/** Every scene as a {@link Cut}, in document order. Pure. */
export function listCuts(doc: CFDocument): Cut[] {
	return resolveTimeline(doc).map((segment) => {
		const scene = segment.scene;
		return {
			sceneId: scene.id,
			index: segment.index,
			name: scene.name,
			cutNumber: scene.storyboard?.cutNumber.trim() ?? '',
			label: cutLabel(scene, segment.index),
			startMs: segment.startMs,
			endMs: segment.endMs,
			durationMs: segment.durationMs,
			transitionIn: incomingTransition(doc, segment.index),
			meta: storyboardMeta(scene),
			hasMeta: scene.storyboard !== undefined
		};
	});
}

/** Options of {@link renumberCuts} and {@link cutNumberAssignments}. */
export interface RenumberOptions {
	/**
	 * `false` (default): number every cut `1`, `2`, `3`, … in document order.
	 * `true`: keep every cut number that is set and give only the blank ones a
	 * number: `1` for a first cut when `1` is free, otherwise the number part
	 * of the previous cut plus the first free letter suffix (`3A`, `3B`, …
	 * after `3`; `AA` follows `Z`), so inserted cuts never shift the numbers a
	 * team already uses.
	 */
	locked?: boolean;
}

/** `0 → A`, `25 → Z`, `26 → AA`. */
function letters(index: number): string {
	let n = index;
	let out = '';
	while (n >= 0) {
		out = String.fromCharCode(65 + (n % 26)) + out;
		n = Math.floor(n / 26) - 1;
	}
	return out;
}

/** The leading digits of a cut number, or `1` when it has none. */
function baseNumber(cutNumber: string): string {
	return /^(\d+)/u.exec(cutNumber)?.[1] ?? '1';
}

/** The cut number every scene gets from {@link renumberCuts}, in document order. Pure. */
export function cutNumberAssignments(doc: CFDocument, options: RenumberOptions = {}): string[] {
	if (!options.locked) return doc.scenes.map((_, index) => String(index + 1));
	const used = new Set<string>();
	for (const scene of doc.scenes) {
		const number = scene.storyboard?.cutNumber.trim() ?? '';
		if (number !== '') used.add(number);
	}
	let previous: string | null = null;
	return doc.scenes.map((scene) => {
		const existing = scene.storyboard?.cutNumber.trim() ?? '';
		if (existing !== '') {
			previous = existing;
			return existing;
		}
		let next: string;
		if (previous === null && !used.has('1')) next = '1';
		else {
			const rawBase = previous === null ? '1' : baseNumber(previous);
			let suffix = 0;
			let candidate = '';
			for (;;) {
				const sfx = letters(suffix);
				const base = rawBase.slice(0, Math.max(0, 32 - sfx.length));
				candidate = `${base}${sfx}`;
				if (!used.has(candidate)) break;
				suffix++;
			}
			next = candidate;
		}
		used.add(next);
		previous = next;
		return next;
	});
}

/**
 * A copy of `doc` whose scenes carry the cut numbers of
 * {@link cutNumberAssignments}. A scene without storyboard fields gets them
 * (empty texts). Scenes whose number does not change are the same objects,
 * and when nothing changes `doc` itself is returned. Pure: `doc` is not
 * modified. To renumber through a store with one undo step, use
 * {@link applyCutNumbers}.
 */
export function renumberCuts(doc: CFDocument, options: RenumberOptions = {}): CFDocument {
	const numbers = cutNumberAssignments(doc, options);
	let changed = false;
	const scenes = doc.scenes.map((scene, index) => {
		const number = numbers[index]!;
		if (scene.storyboard?.cutNumber === number) return scene;
		changed = true;
		return { ...scene, storyboard: { ...storyboardMeta(scene), cutNumber: number } };
	});
	return changed ? { ...doc, scenes } : doc;
}
