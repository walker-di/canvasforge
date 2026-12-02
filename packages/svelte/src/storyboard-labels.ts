import type { Transition } from '@canvasforge/editor';
import type { CameraAngle, CameraMoveType, ShotSize } from '@canvasforge/storyboard';
import { formatMessage, type Messages } from './messages.js';

/** Shot size, camera angle and camera move names joined by ` · ` (empty when none is set). */
export function cameraSummary(camera: { shotSize?: ShotSize | undefined; cameraAngle?: CameraAngle | undefined; cameraMove?: CameraMoveType | undefined }, m: Messages): string {
	return [camera.shotSize && m.shotSizes[camera.shotSize], camera.cameraAngle && m.cameraAngles[camera.cameraAngle], camera.cameraMove && m.cameraMoves[camera.cameraMove]].filter(Boolean).join(' · ');
}

/** A transition into a cut, localised: `Crossfade`, `Slide (from the left)`; `null` is the `cut` name. */
export function transitionLabel(transition: Transition | null | undefined, m: Messages): string {
	const name = m.transitions[transition?.kind ?? 'cut'];
	if (transition && 'direction' in transition) {
		const directions = { left: m.directionLeft, right: m.directionRight, up: m.directionUp, down: m.directionDown, diagonal: m.directionDiagonal } as const;
		return formatMessage(m.transitionWithDirection, { transition: name, direction: directions[transition.direction] });
	}
	return name;
}

/** Whether a key event comes from a field that types text (keys there belong to the field). */
export function isTypingTarget(target: EventTarget | null): boolean {
	if (!(target instanceof HTMLElement)) return false;
	if (target.isContentEditable || target instanceof HTMLTextAreaElement || target instanceof HTMLSelectElement) return true;
	if (target instanceof HTMLInputElement) return !['button', 'checkbox', 'radio', 'range', 'submit', 'reset', 'color', 'file'].includes(target.type);
	return false;
}
