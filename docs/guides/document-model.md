---
title: Document model
---

# Document model

The CanvasForge document is the single source of truth. Renderers, exporters, the editor and the server are projections of it and never own state. It is plain JSON, so it can be stored, diffed, sent to a server or written by an agent.

## Structure

```text
CFDocument            size, fps, background, fonts, assets, variables, audioTracks
└─ Scene[]            a page / cut: duration, transitionIn, camera, storyboard notes
   └─ Layer[]         ordered; later layers draw on top; role 'content' or 'guide'
      └─ Node[]       group, shape, path, text, image, svg, video, audio, model3d, procedural
         └─ (group) children: Node[]
```

| Part | Holds |
|---|---|
| `CFDocument` | `schemaVersion`, `id`, `title`, `width` x `height` (px), `fps` (24, 25, 30, 50 or 60), `background`, `fonts` (faces loaded from font assets), `assets` (every media file once, by id), `variables` (template variables), `scenes`, `audioTracks`, `meta` (host data, never read by the engine) |
| `Scene` | `durationMs`, optional own `width` / `height` and `background`, `transitionIn` (played over the tail of the previous scene), `camera` (a normalised rectangle, keyframable), `layers`, `storyboard` notes |
| `Layer` | `visible`, `locked`, `opacity`, `role` (`guide` layers are editor aids and never export), `children` |
| Node fields every type has | `id`, `name`, `visible`, `locked`, `transform` (`x`, `y`, `scaleX`, `scaleY`, `rotation`, `skewX`, `skewY`, `anchorX`, `anchorY`), `opacity`, `blendMode`, `filters`, `mask`, `clip` (the time window inside the scene where the node shows), `effects` |

Conventions:

- **Time** is integer milliseconds (plan D5). Keyframe times are scene-local; frame time is `round(floor(frame) * 1000 / fps)` (core `frameToMs`), so there is no float drift.
- **Lengths** are canvas pixels; **rotation and skew** are degrees; `anchorX` / `anchorY` are fractions of the node box (`0.5, 0.5` is the centre, and `x` / `y` place the anchor).
- **Colours** are `#rrggbb` or `#rrggbbaa`.
- **Animated values** are either a constant or `{ keyframes: [{ atMs, value, easing? }] }` ([Timeline and animation](./timeline-and-animation.md)).
- **Text** (`TextNode`) is a plain string with a base style and style runs over UTF-16 ranges. One layout module in core breaks lines for the renderer, SVG and PDF, so they agree (plan D7).
- **Assets** are referenced by id. `src` is an `https:` URL, a `data:` / `blob:` URL (client only) or `asset:assets/<sha256>.<ext>` inside a `.cfz` bundle.

The published [JSON Schema](https://github.com/walker-di/canvasforge/blob/main/docs/schema/canvasforge-document-1.0.json) is generated from the Zod schema in core (`bun run schema:gen`), so editors and other languages can validate documents too. Every type has its own page in the API reference (`CFDocument`, `Scene`, `Node`, …).

## Create a document

<!-- snippet: examples/guides/src/document.ts#imports -->
```ts
import {
	addNode,
	createStore,
	parseAnyVersion,
	SCHEMA_VERSION,
	setNodeProps,
	type CFDocument,
	type ShapeNode,
	type TextNode
} from '@canvasforge/core';
```

<!-- snippet: examples/guides/src/document.ts#minimal-document -->
```ts
/** A 1280 x 720 document with one 3 s scene, a rounded rectangle and a line of text. */
export function createDocument(): CFDocument {
	const transform = (x: number, y: number) => ({ x, y, scaleX: 1, scaleY: 1, rotation: 0, skewX: 0, skewY: 0, anchorX: 0.5, anchorY: 0.5 });
	const card: ShapeNode = {
		id: 'card',
		name: 'Card',
		type: 'shape',
		shape: 'rect',
		visible: true,
		locked: false,
		transform: transform(640, 360),
		opacity: 1,
		width: 720,
		height: 360,
		cornerRadius: 32,
		fill: '#4f6bed'
	};
	const title: TextNode = {
		id: 'title',
		name: 'Title',
		type: 'text',
		visible: true,
		locked: false,
		transform: transform(640, 360),
		opacity: 1,
		width: 640,
		autoHeight: true,
		text: 'Hello, CanvasForge',
		runs: [],
		paragraph: { align: 'center', lineHeight: 1.2 },
		base: { fontFamily: 'sans-serif', fontSize: 56, fontWeight: 700, italic: false, fill: '#ffffff', letterSpacing: 0 }
	};
	return {
		schemaVersion: SCHEMA_VERSION,
		id: 'hello',
		title: 'Hello',
		width: 1280,
		height: 720,
		fps: 30,
		background: '#f6f1e7',
		fonts: [],
		assets: {},
		variables: {},
		audioTracks: [],
		scenes: [
			{
				id: 'scene-1',
				name: 'Opening',
				durationMs: 3000,
				layers: [{ id: 'layer-1', name: 'Content', visible: true, locked: false, opacity: 1, children: [card, title] }]
			}
		]
	};
}
```

## Validate and migrate

Treat any document from outside (a file, a request, storage) as untrusted. `parseAnyVersion` upgrades older schema versions with the registered migrations and then validates with `parseDocument`. Neither throws: both return `{ ok: true, value }` or `{ ok: false, issues }` with a dotted path per issue.

<!-- snippet: examples/guides/src/document.ts#load-json -->
```ts
/**
 * Reads a document from untrusted JSON (a file, a request body, local storage): older schema versions are
 * migrated first, then the result is validated. Throws with the first issues when it is not a document.
 */
export function loadDocument(json: string): CFDocument {
	const raw: unknown = JSON.parse(json);
	const result = parseAnyVersion(raw); // `migrate` then `parseDocument`: a ParseResult, it never throws
	if (!result.ok) {
		const issues = result.issues.slice(0, 3).map((issue) => `${issue.path}: ${issue.message}`);
		throw new Error(`not a CanvasForge document: ${issues.join('; ')}`);
	}
	return result.value;
}
```

Schema `1.0` is the first published version, so the migration registry (`MIGRATIONS`) is empty today. A future schema adds a step keyed by the version it migrates from (`{ '1.0': { to: '1.1', migrate } }`) and bumps `SCHEMA_VERSION`; `migrate` follows the chain on a deep copy and never mutates its input. Validate a document before you open it: `createEditor` checks only that it has a scene, and commands check what they write, not the whole document.

## Edit through a store

`createStore` (core) holds the document and its undo history. Every command (`addNode`, `setNodeProps`, `setKeyframe`, `addScene`, `defineVariable`, …) validates its input, writes one transaction and fails with a `CommandError` (`code`: `invalid`, `not_found`, `in_use`, …) without touching the document when the input is wrong. The store deep-freezes the document you give it (in place) and hands out a new frozen document for each change, so a document you hold is never mutated.

<!-- snippet: examples/guides/src/document.ts#store -->
```ts
/** Edits a document through a store: every command is one undo step, and the document stays valid. */
export function editWithStore(doc: CFDocument): { edited: CFDocument; undone: CFDocument; labels: string[] } {
	const store = createStore(doc);
	const unsubscribe = store.subscribe((next, patches, source) => {
		// `source` is 'transact', 'undo', 'redo', 'replace' or 'gesture'; `patches` are Immer patches.
		void next;
		void patches;
		void source;
	});

	// Commands validate their input and throw a CommandError (code `invalid`, `not_found`, ...) instead of
	// writing an invalid document.
	setNodeProps(store, 'card', { fill: '#e0533d', cornerRadius: 48 });
	addNode(store, { sceneId: 'scene-1', layerId: 'layer-1' }, {
		id: 'badge',
		type: 'shape',
		shape: 'star',
		points: 5,
		innerRatio: 0.5,
		visible: true,
		locked: false,
		transform: { x: 1100, y: 140, scaleX: 1, scaleY: 1, rotation: 0, skewX: 0, skewY: 0, anchorX: 0.5, anchorY: 0.5 },
		opacity: 1,
		width: 120,
		height: 120,
		fill: '#ffb547'
	});
	const edited = store.get(); // a new, deeply frozen document; `doc` is unchanged

	// Your own edit as one undo step: an Immer recipe on a draft.
	store.transact('rename', (draft) => {
		draft.title = 'Hello again';
	});

	store.undo(); // the rename
	store.undo(); // the star
	const undone = store.get();
	const labels = store.history().map((entry) => entry.label);
	unsubscribe();
	return { edited, undone, labels };
}
```

- **Undo granularity.** One command is one history entry. Commands with the same label and target within 500 ms coalesce (typing a name, dragging a slider), so they undo together. Stage drags use a *gesture* (`beginGesture`): live updates while the pointer moves, one entry when it commits.
- **Patches.** Subscribers get Immer patches with each change, so a host can sync a server or its own history. With `history: 'external'` the store records nothing and the host owns undo.
- **The editor's store.** `editor.store` is a core store: core commands work on it directly and the stage, panels and history pick the change up like any editor command.

## Next

- [Editing](./editing.md) for the editor's own commands.
- [Exporting](./exporting.md) for `.cfz` bundles, the self-contained form of a document and its assets.
