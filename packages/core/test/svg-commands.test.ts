import { describe, expect, it } from 'vitest';
import {
	CommandError,
	MAX_SVG_RECOLOR_ENTRIES,
	addImportedSvg,
	createStore,
	findNode,
	importSvg,
	parseDocument,
	removeNodes,
	setSvgColor,
	setSvgRecolor,
	type CFDocument,
	type CommandErrorCode,
	type DocumentStore,
	type SvgNode
} from '../src/index.js';
import { doc, rect, scene } from './helpers.js';

const ICON = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><rect width="10" height="10" fill="#ff0000"/><circle cx="5" cy="5" r="3" fill="#0000ff"/></svg>';

function makeStore(value: CFDocument): DocumentStore {
	let t = 0;
	return createStore(value, { now: () => (t += 10_000) });
}

function roundTrip(store: DocumentStore, run: () => unknown, label: string): void {
	const before = store.get();
	const entries = store.history().length;
	run();
	const after = store.get();
	expect(after).not.toBe(before);
	expect(store.history().length).toBe(entries + 1);
	expect(store.history()[entries]!.label).toBe(label);
	expect(store.undo()).toBe(true);
	expect(store.get()).toEqual(before);
	expect(store.redo()).toBe(true);
	expect(store.get()).toEqual(after);
	expect(parseDocument(structuredClone(after)).ok).toBe(true);
}

function expectFailure(store: DocumentStore, run: () => unknown, code: CommandErrorCode): void {
	const before = store.get();
	expect(run).toThrow(CommandError);
	try {
		run();
	} catch (error) {
		expect((error as CommandError).code).toBe(code);
	}
	expect(store.get()).toBe(before);
}

const parent = { sceneId: 's', layerId: 's-layer' };
const svgNode = (store: DocumentStore, id: string): SvgNode => findNode(store.get(), id)!.node as SvgNode;

describe('addImportedSvg', () => {
	it('adds the asset and the node as one undo entry', async () => {
		const store = makeStore(doc([scene('s', 1000, [rect('r')])]));
		const imported = await importSvg(ICON, { nodeId: 'icon', center: { x: 50, y: 50 } });
		roundTrip(store, () => addImportedSvg(store, parent, imported), 'import-svg');
		expect(store.get().assets[imported.asset.id]).toEqual(imported.asset);
		expect(store.get().scenes[0]!.layers[0]!.children.map((node) => node.id)).toEqual(['r', 'icon']);
		store.undo();
		expect(store.get().assets).toEqual({});
		expect(findNode(store.get(), 'icon')).toBeUndefined();
	});

	it('reuses an asset with the same content and inserts at an index', async () => {
		const store = makeStore(doc([scene('s', 1000, [rect('r')])]));
		addImportedSvg(store, parent, await importSvg(ICON, { nodeId: 'a' }));
		const again = await importSvg(ICON, { nodeId: 'b' });
		roundTrip(store, () => addImportedSvg(store, parent, again, 0), 'import-svg');
		expect(Object.keys(store.get().assets)).toEqual([again.asset.id]);
		expect(store.get().scenes[0]!.layers[0]!.children.map((node) => node.id)).toEqual(['b', 'r', 'a']);
		// Deleting the nodes keeps the shared asset entry (nothing references it any more).
		removeNodes(store, ['a', 'b']);
		expect(Object.keys(store.get().assets)).toEqual([again.asset.id]);
	});

	it('normalises a recolour map on the imported node', async () => {
		const store = makeStore(doc([scene('s', 1000)]));
		const imported = await importSvg(ICON, { nodeId: 'a' });
		addImportedSvg(store, parent, { ...imported, node: { ...imported.node, recolor: { RED: '#0F0', '#00f': 'blue' } } });
		expect(svgNode(store, 'a').recolor).toEqual({ '#ff0000': '#00ff00' });
	});

	it('refuses mismatched or conflicting input without touching the document', async () => {
		const store = makeStore(doc([scene('s', 1000, [rect('r')])]));
		const imported = await importSvg(ICON, { nodeId: 'a' });
		expectFailure(store, () => addImportedSvg(store, parent, { ...imported, node: { ...imported.node, assetId: 'other' } }), 'invalid');
		expectFailure(store, () => addImportedSvg(store, parent, { ...imported, asset: { ...imported.asset, kind: 'image' } }), 'invalid');
		expectFailure(store, () => addImportedSvg(store, parent, { ...imported, node: { ...imported.node, id: 'r' } }), 'invalid');
		expectFailure(store, () => addImportedSvg(store, { sceneId: 's', layerId: 'nope' }, imported), 'not_found');
		expectFailure(store, () => addImportedSvg(store, parent, imported, 5), 'invalid');
		addImportedSvg(store, parent, imported);
		const other = await importSvg(ICON.replace('#ff0000', '#00ff00'), { nodeId: 'b', assetId: imported.asset.id });
		expectFailure(store, () => addImportedSvg(store, parent, other), 'invalid');
	});
});

describe('svg recolour commands', () => {
	async function fixture(): Promise<CFDocument> {
		const imported = await importSvg(ICON, { nodeId: 'icon' });
		return doc([scene('s', 1000, [imported.node, rect('r')])], { assets: { [imported.asset.id]: imported.asset } });
	}

	it('setSvgRecolor replaces the map normalised; reset removes the key; one entry per call', async () => {
		const store = makeStore(await fixture());
		roundTrip(store, () => setSvgRecolor(store, 'icon', { Red: 'rgb(0 255 0)', '#00f': '#0000ff', 'blue ': '#fff8' }), 'set-svg-recolor');
		// The identity entry for #0000ff is dropped; the later "blue " key wins over it.
		expect(svgNode(store, 'icon').recolor).toEqual({ '#0000ff': '#ffffff88', '#ff0000': '#00ff00' });
		expect(store.history().at(-1)!.target).toBeUndefined();
		roundTrip(store, () => setSvgRecolor(store, 'icon', undefined), 'set-svg-recolor');
		expect('recolor' in svgNode(store, 'icon')).toBe(false);
		let t = 0;
		const quick = createStore(await fixture(), { now: () => (t += 10) });
		setSvgRecolor(quick, 'icon', { '#ff0000': '#000000' });
		setSvgRecolor(quick, 'icon', {});
		expect(quick.history().length).toBe(2);
	});

	it('setSvgColor coalesces a drag on one swatch, but not across swatches or nodes', async () => {
		let t = 0;
		const store = createStore(await fixture(), { now: () => (t += 10) });
		for (const to of ['#111111', '#222222', '#333333']) setSvgColor(store, 'icon', '#FF0000', to);
		expect(store.history().length).toBe(1);
		expect(store.history()[0]).toMatchObject({ label: 'svg-recolor', target: 'icon:recolor:#ff0000' });
		expect(svgNode(store, 'icon').recolor).toEqual({ '#ff0000': '#333333' });
		setSvgColor(store, 'icon', 'blue', '#444444');
		setSvgColor(store, 'icon', 'blue', '#555555');
		expect(store.history().length).toBe(2);
		expect(svgNode(store, 'icon').recolor).toEqual({ '#0000ff': '#555555', '#ff0000': '#333333' });
		store.undo();
		expect(svgNode(store, 'icon').recolor).toEqual({ '#ff0000': '#333333' });
		store.undo();
		expect('recolor' in svgNode(store, 'icon')).toBe(false);
		store.redo();
		store.redo();
		expect(svgNode(store, 'icon').recolor).toEqual({ '#0000ff': '#555555', '#ff0000': '#333333' });
	});

	it('setSvgColor back to the original (or null) removes the entry', async () => {
		const store = makeStore(await fixture());
		setSvgColor(store, 'icon', '#ff0000', '#00ff00');
		roundTrip(store, () => setSvgColor(store, 'icon', '#ff0000', '#FF0000'), 'svg-recolor');
		expect('recolor' in svgNode(store, 'icon')).toBe(false);
		setSvgColor(store, 'icon', '#ff0000', '#00ff00');
		setSvgColor(store, 'icon', '#ff0000', null);
		expect('recolor' in svgNode(store, 'icon')).toBe(false);
	});

	it('refuses bad input without touching the document', async () => {
		const store = makeStore(await fixture());
		expectFailure(store, () => setSvgRecolor(store, 'nope', {}), 'not_found');
		expectFailure(store, () => setSvgRecolor(store, 'r', {}), 'invalid');
		expectFailure(store, () => setSvgRecolor(store, 'icon', { notacolor: '#fff' }), 'invalid');
		expectFailure(store, () => setSvgRecolor(store, 'icon', { '#fff': 'url(#x)' }), 'invalid');
		expectFailure(store, () => setSvgColor(store, 'icon', 'none', '#fff'), 'invalid');
		expectFailure(store, () => setSvgColor(store, 'icon', '#fff', 'transparent'), 'invalid');
		const many = Object.fromEntries(Array.from({ length: MAX_SVG_RECOLOR_ENTRIES + 1 }, (_, i) => [`#${i.toString(16).padStart(6, '0')}`, '#ffffff']));
		expectFailure(store, () => setSvgRecolor(store, 'icon', many), 'invalid');
	});
});
