# @canvasforge/storyboard

Headless storyboard helpers for a CanvasForge document (plan section 2.10, CF-501): cuts and cut numbers, duration notation, a Markdown shot list, a JSON-ready beat sheet, ekonte (絵コンテ) rows and animatic captions. Each scene of the document is one cut; its pre-production notes live in `scene.storyboard` (`StoryboardMeta`: `cutNumber`, `shotSize`, `cameraAngle`, `cameraMove`, `action`, `dialogue`, `sound`, `telop`, `reuse`, `ux { stage, emotion, touchpoint }`).

## Install

```sh
npm install @canvasforge/storyboard@next
```

ESM only, with TypeScript declarations; Node 22 or later outside the browser. Not on npm yet: the first release waits on the owner's npm setup (CF-506, see [releasing](https://github.com/walker-di/canvasforge/blob/main/docs/releasing.md)), so until then use it from a checkout of the repository (`bun install`, `bun run build`). Once releases start, versions before 1.0.0 are published under the `next` dist-tag.

The package depends on `@canvasforge/core` only. It has no DOM, no renderer and no UI framework, reads no clock, and runs in a browser, Bun, Node or a Worker. The Board, Ekonte and Animatic **views** that use it are in [`@canvasforge/svelte`](../svelte/README.md).

```ts
import { ekonteRows, listCuts, toShotListMarkdown, animaticCaptions } from '@canvasforge/storyboard';

const markdown = toShotListMarkdown(doc, { timing: 'sec_frames' });
const rows = ekonteRows(doc); // CUT, PICTURE, ACTION/CAMERA, DIALOGUE/SE/BGM, TIME
const { captions } = animaticCaptions(doc, 4200); // what the animatic shows at 4.2 s
```

## Timing

Time follows the document (D5: integer milliseconds; D6: scenes laid end to end, a scene's `transitionIn` plays over the tail of the previous scene and never changes the total).

| Function | |
|---|---|
| `formatTimecode(ms, fps, mode = 'seconds')` | `seconds`: `3.5s`, or `3.25s` when the hundredths are not zero. `sec_frames`: whole seconds plus frames at `fps`, `3+12` (ekonte timing sheets). Non-finite or negative time formats as zero. Not the same function as core's `formatTimecode` (`MM:SS.d`). |
| `parseDurationInput(raw, fps)` | Reads what a person types: `3+12`, `3.5`, `3.5s`, `3,5`, `.5`, `12 sec`, `4秒`, `1500ms`, `1:05.2`. Clamped to the scene range (200 ms to 10 min) and an integer, however many digits are typed (`99999999` is 10 min); `null` when it cannot be read. Every string `formatTimecode` returns reads back: exactly the duration rounded to a frame for `sec_frames`, within 5 ms for `seconds`. |
| `clampSceneDuration(ms)` | Clamp and round to the scene duration range. |
| `TIMING_MODES` | `['seconds', 'sec_frames']`. |

## Cuts

| Function | |
|---|---|
| `listCuts(doc)` | Every scene as a `Cut`: `sceneId`, `index`, `name`, `cutNumber` (trimmed, may be empty), `label` (the cut number, or the 1-based position), `startMs`, `endMs`, `durationMs`, `transitionIn` (the transition that plays into it, `null` for the first cut, a `cut` or 0 ms), `meta` (storyboard fields, never missing) and `hasMeta`. |
| `cutLabel(scene, index)`, `storyboardMeta(scene)`, `emptyStoryboardMeta(cutNumber?)`, `incomingTransition(doc, index)` | The pieces of a `Cut`. |
| `cutNumberAssignments(doc, { locked })` | The number each cut gets. Not locked (default): `1`, `2`, `3`, … in order. Locked: set numbers stay; a blank one becomes `1` when it is the first cut and `1` is free, otherwise the number part of the previous cut plus the first free letter (`3A`, `3B`, …, `3Z`, `3AA`), so inserted cuts never shift numbers a team already uses. |
| `renumberCuts(doc, { locked })` | A copy of the document with those numbers (scenes without storyboard fields get them). Unchanged scenes are the same objects; when nothing changes the document itself is returned. |

## Store commands

Both take a core `DocumentStore` (for an editor, `editor.store`) and are one transaction each, so one undo step.

| Command | Label | |
|---|---|---|
| `applyCutNumbers(store, { locked })` | `renumber-cuts` | Renumber as above. Returns whether anything changed (no history entry when not). |
| `updateStoryboardMeta(store, sceneId, patch)` | `update-storyboard` | Merge fields into a scene's storyboard notes (created with empty texts when missing). `undefined` removes an optional field. Checked against the schema (lengths, codes, known fields only, also inside `ux`); `CommandError` `not_found` or `invalid`. The target is `<sceneId>:<field names>`: typing in one field coalesces, an edit of another field is a step of its own. A patch that changes nothing does nothing and adds no history entry, also on a scene without notes (no empty notes are written). |

## Text exports

| Function | |
|---|---|
| `toShotListMarkdown(doc, { timing?, labels? })` | A Markdown shot list: title, size, fps, cut count, total duration (also as `MM:SS.d`), then one table row per cut: cut, scene, duration, shot, angle, move, transition into the cut, action, dialogue, sound, and notes (telop, reuse, UX fields). Cells escape `|` and `\`, line breaks become spaces, empty cells are `—`. `labels` overrides any column title (`SHOT_LIST_LABELS` holds the English ones). Deterministic. |
| `toBeatSheet(doc)` | `{ schemaVersion: 1, documentId, title, fps, width, height, totalDurationMs, beats }`; each beat has the cut's timing, the transition into it and its `transitionWindow` (the document time span it plays over, at most the previous cut's length), the camera codes, texts, `reuse` and `ux`, missing values as `null`. Plain data: `JSON.stringify` it. |
| `markdownCell(text)`, `describeTransition(transition)` | The cell escaping and the plain transition text (`crossfade 400 ms`, `slide left 700 ms`). |

## Ekonte rows

`ekonteRows(doc)` gives one `EkonteRow` per scene. The five columns of the classic sheet map to:

| Column | Fields |
|---|---|
| CUT | `cut` (label), `cutNumber`, `name` |
| PICTURE | `picture: { sceneId, atMs, width, height }`, where `atMs` is core `scenePosterMs` (the frame where the scene's entrance has settled, before anything leaves) and the size is the scene's |
| ACTION / CAMERA | `action`, `camera: { shotSize?, cameraAngle?, cameraMove? }`, `transition` |
| DIALOGUE / SE / BGM | `dialogue`, `sound`, `telop` |
| TIME | `time: { startMs, endMs, durationMs }` |

Texts are stored values; a UI localises the camera codes and formats the times.

## Animatic captions

`animaticCaptions(doc, ms)` returns what an animatic shows at document time `ms`: `timeMs` (clamped, NaN as 0), `totalMs`, `sceneIndex`, `cut`, `localMs` and `transition` exactly as core `resolveFrame`, and `captions`: the telop and dialogue (trimmed) of the cut on screen. A boundary belongs to the cut that starts there and the last instant to the last cut. While a transition plays, the outgoing cut's caption fades out (`opacity` 1 − progress) and the incoming one fades in (`progress`, the transition's eased progress); a `cut` switches at the boundary. Cuts with neither text have no caption.

## Vocabulary

`SHOT_SIZES`, `CAMERA_ANGLES`, `CAMERA_MOVE_TYPES`, `MIN_SCENE_DURATION_MS`, `MAX_SCENE_DURATION_MS` and the `ShotSize`, `CameraAngle`, `CameraMoveType` and `StoryboardMeta` types are re-exported from core, so UI bindings (which may import only the editor and this package) can list and label them.

## Origin

The helpers port the text exporters and timing rules of the first host application's storyboard tool (its preset, animatic and pack modules), generalised from its panels to CanvasForge scenes: one scene is one cut, a transition belongs to the incoming scene (D6), and the scene duration range of the schema applies.

## Tests

`bunx vitest run --project core packages/storyboard`: seeded round trips of `formatTimecode` / `parseDurationInput` at every fps, the notation table, renumbering with and without locked numbers (letter suffixes past `Z`), both store commands with undo, redo and coalescing, shot list and beat sheet snapshots, ekonte row mapping (poster time, scene size), and animatic captions at boundaries, during transitions and on every frame of seeded documents against `resolveFrame`.
