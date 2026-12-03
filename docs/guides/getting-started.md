---
title: Getting started
---

# Getting started

This guide builds a document, opens it in an editor, mounts the stage with Svelte or React, adds nodes, plays the timeline and exports a PNG and an MP4.

## Install

The packages are not on npm yet: the release workflow is ready, and the first publish waits for the owner (see [releasing](https://github.com/walker-di/canvasforge/blob/main/docs/releasing.md)). Until then, work from a checkout (Bun 1.4 or later):

```sh
git clone https://github.com/walker-di/canvasforge.git
cd canvasforge
bun install
bun run build
```

Once they are published, an app adds the packages it uses plus their peer dependencies (`pixi.js`, plus `mediabunny` and `three` for the editor, whose lazily loaded video and 3D modules a bundler must resolve; `svelte` or `react` for a binding; `@types/three` and `@types/react` for TypeScript projects that type-check libraries). Releases before 1.0.0 go to the `next` dist-tag, so name it until then:

```sh
bun add @canvasforge/editor@next pixi.js mediabunny three
bun add @canvasforge/svelte@next svelte   # or: bun add @canvasforge/react@next react react-dom
```

Heavy parts load on demand (plan D17): the video module and mediabunny when a document first has media, Three.js when it first has a 3D node, the PDF and HyperFrames exporters on their first export. An app that never uses them never downloads them.

## A document

A document is plain JSON. This one has one 3 second scene with a rectangle and a line of text ([Document model](./document-model.md) explains every field):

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

## An editor

`createEditor` from `@canvasforge/editor` wires the document store, the timeline clock, the PixiJS renderer and the stage interaction into one object. Give it a mount element with a size of its own (for example a flex child with `min-height: 0`):

<!-- snippet: examples/guides/src/getting-started.ts#create-editor -->
```ts
import { createEditor, createMemoryAssetLoader, type Editor } from '@canvasforge/editor';
import { createDocument } from './document.ts';

/** Creates an editor for a new document and mounts its canvas (and the selection overlay) in `element`. */
export async function startEditor(element: HTMLElement): Promise<Editor> {
	const editor = await createEditor({
		document: createDocument(),
		// Asset bytes by asset id: Uint8Array, Blob or a URL. Inserted images need no entry (they are `data:` assets).
		assets: createMemoryAssetLoader({}),
		mount: element
	});
	editor.subscribe((state) => {
		// Called now and after every change: document, selection, playhead, undo state, ...
		console.log(state.activeSceneId, state.selection, state.canUndo);
	});
	return editor;
}
```

## Mount a stage with Svelte

`@canvasforge/svelte` has the whole Studio (stage, panels, timeline, scene strip, Board / Ekonte / Animatic views). `<Studio>` creates the editor itself and reports each committed edit through `onchange`:

<!-- snippet: examples/guides/src/svelte/App.svelte#svelte-studio -->
```svelte
<script lang="ts">
	import { untrack } from 'svelte';
	import { createMemoryAssetLoader, type CFDocument } from '@canvasforge/editor';
	import { Studio } from '@canvasforge/svelte';

	let { initial }: { initial: CFDocument } = $props();
	// The first document; later ones come from onchange.
	let document = $state.raw(untrack(() => initial));
	const assets = createMemoryAssetLoader({});
</script>

<div style="height: 100dvh">
	<Studio {document} {assets} onchange={(next) => (document = next)} />
</div>
```

<!-- snippet: examples/guides/src/svelte/main.ts#svelte-mount -->
```ts
import { mount } from 'svelte';
import { createDocument } from '../document.ts';
import App from './App.svelte';

mount(App, { target: document.getElementById('app')!, props: { initial: createDocument() } });
```

## Mount a stage with React

`@canvasforge/react` has the stage and hooks; you build the toolbar. The editor module is imported when the stage mounts, so the entry point is safe to import during server rendering:

<!-- snippet: examples/guides/src/react/App.tsx#react-stage -->
```tsx
import { useState } from 'react';
import { CanvasForgeStage, downloadBlob, useEditor, useExport, useSelection, useTimeline, type CFDocument } from '@canvasforge/react';

function Toolbar() {
	const editor = useEditor(); // null while the editor module loads
	const { ids } = useSelection();
	const { playing, togglePlay } = useTimeline();
	const exporter = useExport();
	return (
		<div role="toolbar" aria-label="Editor">
			<button disabled={!editor} onClick={() => editor?.insertElement('text')}>Add text</button>
			<button disabled={!editor} onClick={togglePlay}>{playing ? 'Pause' : 'Play'}</button>
			<button
				disabled={!editor || exporter.running !== null}
				onClick={async () => downloadBlob(await exporter.png(), 'scene.png')}
			>
				Export PNG
			</button>
			<span role="status">{ids.length} selected</span>
		</div>
	);
}

/** A controlled stage: `onChange` reports a new frozen document per committed edit. */
export function App({ initial }: { initial: CFDocument }) {
	const [document, setDocument] = useState(initial);
	return (
		<CanvasForgeStage document={document} onChange={setDocument} style={{ height: '100vh' }}>
			<Toolbar />
		</CanvasForgeStage>
	);
}
```

<!-- snippet: examples/guides/src/react/main.tsx#react-mount -->
```tsx
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { createDocument } from '../document.ts';
import { App } from './App.tsx';

createRoot(document.getElementById('root')!).render(
	<StrictMode>
		<App initial={createDocument()} />
	</StrictMode>
);
```

[`examples/react-minimal`](https://github.com/walker-di/canvasforge/tree/main/examples/react-minimal) is a complete React editor with image insert and MP4 export in under 80 lines.

## Add nodes

`insertElement` adds a rectangle, ellipse, polygon, star, line, arrow, text, chart, particles or spectrum, centred in the visible part of the stage. Every insert and every command is one undo step:

<!-- snippet: examples/guides/src/getting-started.ts#add-nodes -->
```ts
/** Adds elements to the active scene: each insert is one undo step and selects the new node. */
export function addNodes(editor: Editor): string[] {
	const text = editor.insertElement('text');
	const star = editor.insertElement('star', { defaults: { fill: '#ffb547' } });
	const chart = editor.insertElement('chart');
	// Plain node edits go through commands (validated, one undo step for the whole list).
	editor.commands.setNodesProps([{ id: star, patch: { opacity: 0.8 } }]);
	return [text, star, chart];
}
```

Images, SVG, video, audio and 3D files have their own inserts (`insertImage`, `importSvg`, `insertVideo`, `insertAudio`, `insertModel3dFile`).

## Play the timeline

Scenes play end to end. `seek` takes a document time in milliseconds; `on('time')` reports the playhead:

<!-- snippet: examples/guides/src/getting-started.ts#play -->
```ts
/** Plays the timeline from the start; playback stops by itself at the end. */
export function playFromStart(editor: Editor): void {
	editor.seek(0);
	editor.play();
	const off = editor.on('time', (timeMs) => {
		if (timeMs >= editor.getState().durationMs) off();
	});
}
```

## Export PNG and MP4

`export.png` draws one scene; `export.video` renders the whole document frame by frame with its sound mixed in. `canVideo('mp4')` reports MP4 as supported with the first codec this browser encodes into it: H.264, then HEVC, VP9 or AV1 (Chromium without proprietary codecs writes VP9 into MP4). Check its `videoCodec` when the file must play everywhere, and fall back to WebM:

<!-- snippet: examples/guides/src/getting-started.ts#export -->
```ts
/**
 * MP4 where this browser encodes H.264 into it, WebM otherwise. `canVideo('mp4')` is `supported` with HEVC, VP9
 * or AV1 too (Chromium without proprietary codecs writes VP9 into MP4), so check `videoCodec` when the file must
 * play everywhere.
 */
export async function videoFormat(editor: Pick<Editor, 'export'>): Promise<'mp4' | 'webm'> {
	const mp4 = await editor.export.canVideo('mp4');
	return mp4.supported && mp4.videoCodec === 'avc' ? 'mp4' : 'webm';
}

/** Exports the active scene as a PNG and the whole document as a video. */
export async function exportFiles(editor: Editor): Promise<{ png: Blob; video: Blob | null }> {
	const png = await editor.export.png({ scale: 2 });
	const video = await editor.export.video({
		format: await videoFormat(editor),
		onProgress: (progress) => console.log(`${Math.round(progress.fraction * 100)} %`)
	});
	return { png, video };
}
```

When you are done, destroy the editor to free its WebGL context:

<!-- snippet: examples/guides/src/getting-started.ts#destroy -->
```ts
/** Stops the clock and frees the WebGL context, the canvas and the overlay. */
export function stopEditor(editor: Editor): void {
	editor.destroy();
}
```

## Next

- [Editing](./editing.md): selection, transforms, crop, snapping and text.
- [Timeline and animation](./timeline-and-animation.md): keyframes, transitions and cameras.
- [Exporting](./exporting.md): every format, including server rendering.
