// Samples of docs/guides/document-model.md and getting-started.md. They run in Node (examples/guides/test).
// #region imports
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
// #endregion imports

// #region minimal-document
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
// #endregion minimal-document

// #region load-json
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
// #endregion load-json

// #region store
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
// #endregion store
