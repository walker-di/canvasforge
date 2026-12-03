// CF-502: the React bindings import and render on a server (Node, no DOM): no window access at module
// load, the editor module is not imported, and the stage renders its empty frame with the loading status.
import { createElement } from 'react';
import { renderToString } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { twoScenes } from './fixtures.js';

describe('@canvasforge/react on the server (CF-502)', () => {
	it('imports without a DOM and server-renders the stage frame without loading the editor', async () => {
		expect(typeof (globalThis as { window?: unknown }).window).toBe('undefined');
		const react = await import('../src/index.js');
		let loaded = 0;
		function Toolbar() {
			const editor = react.useEditor();
			const selection = react.useSelection();
			const timeline = react.useTimeline();
			const exporter = react.useExport();
			const cuts = react.useCuts();
			return createElement('p', null, `${editor === null} ${selection.ids.length} ${timeline.timeMs} ${exporter.running} ${cuts.length}`);
		}
		const html = renderToString(
			createElement(
				react.CanvasForgeStage,
				{
					document: twoScenes(),
					messages: react.ptBR,
					loadEditor: async () => {
						loaded++;
						return import('@canvasforge/editor');
					}
				},
				createElement(Toolbar)
			)
		);
		expect(loaded).toBe(0);
		expect(html).toContain('<p>true 0 0 null 0</p>');
		expect(html).toContain('role="group"');
		expect(html).toContain('aria-busy="true"');
		expect(html).toContain('Carregando o editor…');
		expect(html).toContain('data-cf-react-mount=""');
	});

	it('resolves message overrides and formats placeholders', async () => {
		const { en, ja, resolveMessages, formatMessage } = await import('../src/index.js');
		expect(resolveMessages()).toBe(en);
		expect(resolveMessages({ loading: 'Wait' })).toEqual({ ...en, loading: 'Wait' });
		expect(Object.keys(ja).sort()).toEqual(Object.keys(en).sort());
		expect(formatMessage(ja.stage, { scene: 'A' })).toBe('キャンバスのプレビュー: A');
		expect(formatMessage('{missing}', {})).toBe('{missing}');
	});

	it('shallowEqual distinguishes distinct Set, Map, Date and RegExp instances', async () => {
		const { shallowEqual } = await import('../src/index.js');
		expect(shallowEqual(new Set(['a']), new Set(['b']))).toBe(false);
		expect(shallowEqual(new Map([['a', 1]]), new Map([['a', 2]]))).toBe(false);
		expect(shallowEqual(new Date(1000), new Date(2000))).toBe(false);
		expect(shallowEqual(/a/, /b/)).toBe(false);
		expect(shallowEqual({ a: 1, b: 2 }, { a: 1, b: 2 })).toBe(true);
		expect(shallowEqual([1, 2], [1, 2])).toBe(true);
		expect(shallowEqual(Object.assign(Object.create(null), { a: 1 }), { a: 1 })).toBe(true);
	});
});
