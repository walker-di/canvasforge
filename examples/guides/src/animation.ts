// Samples of docs/guides/timeline-and-animation.md. The core functions run in Node (examples/guides/test);
// the editor ones are browser code, type-checked by `bun run check:docs`.
import {
	addEffect,
	addScene,
	cameraPresetKeyframes,
	createStore,
	resolveFrame,
	sampleNumber,
	setCamera,
	setKeyframe,
	totalDurationMs,
	updateScene,
	type CFDocument,
	type Node
} from '@canvasforge/core';
import type { Editor } from '@canvasforge/editor';

// #region keyframes
/** Fades the card in over the first 600 ms and slides it up 80 px with an ease-out. */
export function animateCard(doc: CFDocument): CFDocument {
	const store = createStore(doc);
	setKeyframe(store, 'card', 'opacity', 0, 0);
	setKeyframe(store, 'card', 'opacity', 600, 1);
	setKeyframe(store, 'card', 'transform.y', 0, 440, 'ease_out'); // the easing runs from this keyframe to the next
	setKeyframe(store, 'card', 'transform.y', 600, 360);
	return store.get();
}

/** Reads an animated value at a scene-local time, exactly as every renderer and exporter does. */
export function cardOpacityAt(doc: CFDocument, localMs: number): number {
	const card = doc.scenes[0]!.layers[0]!.children.find((node: Node) => node.id === 'card')!;
	return sampleNumber(card.opacity, localMs);
}
// #endregion keyframes

// #region transitions
/** Adds a second scene that comes in with a wipe. The transition plays over the tail of scene 1 (D6). */
export function addWipeScene(doc: CFDocument): CFDocument {
	const store = createStore(doc);
	const second = addScene(store, { name: 'Second', durationMs: 2000, background: '#1b1d22' });
	updateScene(store, second, { transitionIn: { kind: 'wipe', direction: 'left', durationMs: 500 } });
	return store.get();
}

/** What is on screen at a document time: the scene, its local time and the running transition. */
export function describeFrame(doc: CFDocument, ms: number): string {
	const frame = resolveFrame(doc, ms);
	const transition = frame.transition ? ` + ${frame.transition.transition.kind} ${Math.round(frame.transition.progress * 100)} %` : '';
	return `scene ${frame.sceneIndex} at ${frame.localMs} ms${transition} (of ${totalDurationMs(doc)} ms)`;
}
// #endregion transitions

// #region camera
/** A Ken Burns push-in over the whole first scene: the camera rect goes from the full scene to its centre 80 %. */
export function pushIn(doc: CFDocument): CFDocument {
	const store = createStore(doc);
	const scene = doc.scenes[0]!;
	setCamera(store, scene.id, { keyframes: cameraPresetKeyframes('push-in', scene.durationMs) });
	return store.get();
}
// #endregion camera

// #region effects
/** Preset animations: a fade in at the start, a pulse while visible and a slide-up exit. */
export function addEffects(doc: CFDocument): CFDocument {
	const store = createStore(doc);
	addEffect(store, 'title', { phase: 'in', preset: 'fade', durationMs: 400 });
	addEffect(store, 'title', { phase: 'loop', preset: 'pulse' });
	addEffect(store, 'title', { phase: 'out', preset: 'slide_up', durationMs: 300 });
	return store.get();
}
// #endregion effects

// #region editor-timeline
/** The same edits through the editor: keyframes at the playhead, a camera preset, a transition, an effect. */
export function animateInEditor(editor: Editor, nodeId: string): void {
	editor.seek(0);
	editor.timeline.addKeyframe(nodeId, 'opacity'); // at the playhead, holding the current value: nothing moves yet
	setKeyframe(editor.store, nodeId, 'opacity', 800, 0.2); // core commands work on the editor's store too (scene-local ms)
	editor.camera.applyPreset('pan-left');
	const { activeSceneId } = editor.getState();
	editor.commands.updateScene(activeSceneId, { transitionIn: { kind: 'iris', durationMs: 600 } });
	editor.commands.addEffect(nodeId, { phase: 'in', preset: 'bounce' });
}
// #endregion editor-timeline
