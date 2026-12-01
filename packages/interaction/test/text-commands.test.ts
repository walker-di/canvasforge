import { MAX_TEXT_LENGTH, createStore, findNode, parseDocument, type TextNode } from '@canvasforge/core';
import { describe, expect, it } from 'vitest';
import { commitTextEdit, styleTextNodes } from '../src/index.js';
import { single, text } from './helpers.js';

// CF-204 text commands never write a document the schema rejects, whatever the editor or an API
// caller hands them.

const nodeOf = (doc: ReturnType<ReturnType<typeof createStore>['get']>): TextNode => findNode(doc, 't')!.node as TextNode;

describe('text commands keep the document schema-valid', () => {
	it('commitTextEdit cuts text past the length limit at a grapheme boundary', () => {
		const store = createStore(single([text('t')]));
		// One more emoji (two UTF-16 units) past the limit: the whole emoji goes.
		const long = `${'a'.repeat(MAX_TEXT_LENGTH - 1)}😀`;
		expect(commitTextEdit(store, 't', { text: long, runs: [{ start: 0, end: long.length, style: { italic: true } }] })).not.toBeNull();
		const node = nodeOf(store.get());
		expect(node.text).toBe('a'.repeat(MAX_TEXT_LENGTH - 1));
		expect(node.runs).toEqual([{ start: 0, end: MAX_TEXT_LENGTH - 1, style: { italic: true } }]);
		expect(parseDocument(store.get()).ok).toBe(true);
	});

	it('styleTextNodes clamps sizes and weights and ignores invalid values', () => {
		const store = createStore(single([text('t')]));
		expect(styleTextNodes(store, ['t'], { fontSize: 0 })).not.toBeNull();
		expect(nodeOf(store.get()).base.fontSize).toBe(1);
		expect(parseDocument(store.get()).ok).toBe(true);
		styleTextNodes(store, ['t'], { fontWeight: 950, fontSize: 5000 });
		expect(nodeOf(store.get()).base).toMatchObject({ fontWeight: 900, fontSize: 2000 });
		expect(parseDocument(store.get()).ok).toBe(true);
		// Nothing valid to apply: nothing recorded.
		const before = store.history().length;
		expect(styleTextNodes(store, ['t'], { fill: 'red', fontSize: Number.NaN })).toBeNull();
		expect(store.history()).toHaveLength(before);
		expect(parseDocument(store.get()).ok).toBe(true);
	});
});
