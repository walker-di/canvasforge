import { scenePosterMs, type CameraAngle, type CameraMoveType, type CFDocument, type Ms, type ShotSize, type Transition } from '@canvasforge/core';
import { listCuts } from './cuts.js';

/**
 * One row of an ekonte (絵コンテ) sheet. The five columns of the classic
 * sheet map to: CUT → `cut`; PICTURE → `picture`; ACTION/CAMERA → `action`,
 * `camera`, `transition`; DIALOGUE/SE/BGM → `dialogue`, `sound`, `telop`;
 * TIME → `time`. Texts are the stored values (empty strings when missing);
 * a UI localises the camera codes and formats the times.
 */
export interface EkonteRow {
	readonly sceneId: string;
	/** Position in `doc.scenes` (0-based). */
	readonly index: number;
	/** CUT: the cut label (cut number, or the 1-based position). */
	readonly cut: string;
	/** `storyboard.cutNumber` as stored, trimmed (empty when none). */
	readonly cutNumber: string;
	/** Scene name as stored. */
	readonly name: string;
	/**
	 * PICTURE: the frame to show. `atMs` is the scene-local poster time (core
	 * `scenePosterMs`: the frame where the entrance has settled, before
	 * anything leaves); `width` × `height` is the scene size.
	 */
	readonly picture: { readonly sceneId: string; readonly atMs: Ms; readonly width: number; readonly height: number };
	/** ACTION: what happens in the cut. */
	readonly action: string;
	/** CAMERA: shot size, angle and move codes (missing when not set). */
	readonly camera: { readonly shotSize?: ShotSize; readonly cameraAngle?: CameraAngle; readonly cameraMove?: CameraMoveType };
	/** The transition into the cut that plays (first cut, `cut` and 0 ms: `null`). */
	readonly transition: Exclude<Transition, { kind: 'cut' }> | null;
	/** DIALOGUE. */
	readonly dialogue: string;
	/** SE / BGM. */
	readonly sound: string;
	/** On-screen text (telop / super). */
	readonly telop: string;
	/** Whether the cut reuses a picture from another cut (bank shot). */
	readonly reuse: boolean;
	/** TIME: duration plus where the cut sits on the document timeline. */
	readonly time: { readonly startMs: Ms; readonly endMs: Ms; readonly durationMs: Ms };
}

/** The document as ekonte rows, one per scene in order (see {@link EkonteRow}). Pure. */
export function ekonteRows(doc: CFDocument): EkonteRow[] {
	return listCuts(doc).map((cut) => {
		const scene = doc.scenes[cut.index]!;
		const meta = cut.meta;
		const camera: { shotSize?: ShotSize; cameraAngle?: CameraAngle; cameraMove?: CameraMoveType } = {};
		if (meta.shotSize !== undefined) camera.shotSize = meta.shotSize;
		if (meta.cameraAngle !== undefined) camera.cameraAngle = meta.cameraAngle;
		if (meta.cameraMove !== undefined) camera.cameraMove = meta.cameraMove;
		return {
			sceneId: cut.sceneId,
			index: cut.index,
			cut: cut.label,
			cutNumber: cut.cutNumber,
			name: cut.name,
			picture: { sceneId: cut.sceneId, atMs: scenePosterMs(doc, cut.sceneId), width: scene.width ?? doc.width, height: scene.height ?? doc.height },
			action: meta.action,
			camera,
			transition: cut.transitionIn,
			dialogue: meta.dialogue,
			sound: meta.sound,
			telop: meta.telop,
			reuse: meta.reuse === true,
			time: { startMs: cut.startMs, endMs: cut.endMs, durationMs: cut.durationMs }
		};
	});
}
