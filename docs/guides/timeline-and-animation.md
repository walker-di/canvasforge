---
title: Timeline and animation
---

# Timeline and animation

Everything that moves is data in the document, sampled by scene time. The renderer, the SVG and PDF exporters, the HyperFrames runtime and the server all call the same core functions, so any frame can be drawn in any order and looks the same everywhere (the determinism guard in CI forbids wall-clock time and `Math.random` in render paths).

## Time

- Scenes play end to end. The document duration is the plain sum of scene durations; transitions never change it (plan D6).
- A node's `clip` (`{ startMs, durationMs }`) is the window inside its scene where it shows; groups clip their children.
- `resolveFrame(doc, ms)` says what is on screen at a document time; `resolveTimeline(doc)` lists the scenes with their start and end.

## Keyframes and easing

Any `Animatable` value is a constant or a sorted list of keyframes. Numeric properties that can be keyframed: `transform.x`, `transform.y`, `transform.scaleX`, `transform.scaleY`, `transform.rotation`, `transform.skewX`, `transform.skewY`, `opacity`, `rotX` / `rotY` / `rotZ` (3D nodes), `volume` (video and audio) and a blur filter's `strength`. A keyframe's `easing` (`linear`, `ease_in`, `ease_out`, `ease_in_out` or `{ cubicBezier: [x1, y1, x2, y2] }`) shapes the segment from that keyframe to the next.

<!-- snippet: examples/guides/src/animation.ts#keyframes -->
```ts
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
```

Before the first keyframe the value holds the first one; after the last it holds the last one.

## Transitions

A scene's `transitionIn` plays over the tail of the previous scene while the incoming scene is held at its local time 0. Kinds: `cut`, `crossfade`, `fade_color` (through a colour), `slide` and `wipe` (with a direction), `zoom`, `iris`, `glitch` and the 3D kinds `cube3d`, `flip3d`, `door3d`. Each has a reference implementation in core (`transitionPixel`, `transition3dGeometry`) that the renderers are tested against.

<!-- snippet: examples/guides/src/animation.ts#transitions -->
```ts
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
```

## Scene cameras

A scene `camera` is a normalised rectangle of the scene (keyframable) that the output frames: a Ken Burns move without touching the nodes. Presets (`push-in`, `pull-out`, `pan-left`, `pan-right`, `tilt-up`, `tilt-down`) become two keyframes; `cameraPresetForMove` maps a storyboard camera move to a preset.

<!-- snippet: examples/guides/src/animation.ts#camera -->
```ts
/** A Ken Burns push-in over the whole first scene: the camera rect goes from the full scene to its centre 80 %. */
export function pushIn(doc: CFDocument): CFDocument {
	const store = createStore(doc);
	const scene = doc.scenes[0]!;
	setCamera(store, scene.id, { keyframes: cameraPresetKeyframes('push-in', scene.durationMs) });
	return store.get();
}
```

Playback, the animatic and video exports frame the output through the camera, and `toSVG` does with `camera: true`. `editor.camera` has the same operations, including a drag of the camera frame on the stage.

## Effects

Effects are preset animations that add to a node's keyframed transform and opacity: `in` presets play at the start of the node's visible window, `out` presets at its end, `loop` presets in between (`fade`, `slide_up`, `zoom`, `spin`, `typewriter`, `float`, `pulse`, `orbit`, `bounce`; each phase accepts a subset). A node takes up to eight.

<!-- snippet: examples/guides/src/animation.ts#effects -->
```ts
/** Preset animations: a fade in at the start, a pulse while visible and a slide-up exit. */
export function addEffects(doc: CFDocument): CFDocument {
	const store = createStore(doc);
	addEffect(store, 'title', { phase: 'in', preset: 'fade', durationMs: 400 });
	addEffect(store, 'title', { phase: 'loop', preset: 'pulse' });
	addEffect(store, 'title', { phase: 'out', preset: 'slide_up', durationMs: 300 });
	return store.get();
}
```

## In the editor

The editor works on the active scene at the playhead. `editor.timeline` adds, moves, nudges, copies and deletes keyframes and edits clip windows (each call one undo step, snapping to frames, the playhead and other keyframes); the Svelte `<Timeline>` panel is built on it.

<!-- snippet: examples/guides/src/animation.ts#editor-timeline -->
```ts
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
```

## Procedural nodes

`procedural` nodes (`bar-chart`, `particles`, `spectrum`) are drawn from their params, a seed and the time since their clip start, with no simulation history: particles are reseeded per life with `mulberry32`, so seeking backwards draws the same frame as playing forwards.
