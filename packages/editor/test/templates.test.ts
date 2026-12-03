// CF-209: template preview state, exports with variables and the variable commands, over a fake
// renderer. Pixels and inline text editing with a real renderer are in templates.browser.test.ts.
import { describe, expect, it } from 'vitest';
import { resolveTemplate, type CFDocument, type ImageNode, type ShapeNode, type TextNode } from '@canvasforge/core';
import { colorBinding, defaultVariableValue, imageBinding, templateVariableRows, variablesOfType, type SvgExportInput } from '../src/index.js';
import { doc, identity, makeEditor, rect, scene } from './helpers.js';

function text(id: string, value: string): TextNode {
	return {
		id,
		type: 'text',
		visible: true,
		locked: false,
		transform: { ...identity },
		opacity: 1,
		width: 100,
		autoHeight: true,
		text: value,
		runs: [],
		paragraph: { align: 'left', lineHeight: 1.2 },
		base: { fontFamily: 'sans-serif', fontSize: 16, fontWeight: 400, italic: false, fill: '#ffffff', letterSpacing: 0 }
	};
}

function image(id: string, assetId: ImageNode['assetId']): ImageNode {
	return { id, type: 'image', visible: true, locked: false, transform: { ...identity }, opacity: 1, assetId, width: 10, height: 10, fit: 'cover' };
}

function template(): CFDocument {
	return doc([scene('s1', 1000, [text('title', 'Hi {{name}} {{extra}}'), rect('box', { colorVars: { fill: 'accent' } }), image('pic', { var: 'photo' }), rect('plain')])], {
		assets: {
			a: { id: 'a', kind: 'image', src: 'data:image/png;base64,AA==', mime: 'image/png' },
			b: { id: 'b', kind: 'image', src: 'data:image/png;base64,AA==', mime: 'image/png' }
		},
		variables: { name: { type: 'text', default: 'Guest' }, accent: { type: 'color', default: '#ff0000' }, photo: { type: 'image', default: 'a' }, unused: { type: 'text', default: '' } }
	});
}

describe('template preview (CF-209)', () => {
	it('is editor state only: not in the document, not in history, frozen', async () => {
		const { editor, fake } = await makeEditor(template());
		const before = editor.store.get();
		const values = { name: 'Ann' };
		editor.setTemplatePreview(values);
		const state = editor.getState();
		expect(state.templatePreview).toEqual({ name: 'Ann' });
		expect(state.templatePreview).not.toBe(values);
		expect(Object.isFrozen(state.templatePreview)).toBe(true);
		expect(editor.store.get()).toBe(before);
		expect(editor.store.history()).toEqual([]);
		expect(state.canUndo).toBe(false);
		expect(fake.templateValues()).toEqual({ name: 'Ann' });
		editor.setTemplatePreview(null);
		expect(editor.getState().templatePreview).toBeNull();
		expect(fake.templateValues()).toBeNull();
	});

	it('json export is the template, never the preview; with variables it applies them', async () => {
		const { editor } = await makeEditor(template());
		editor.setTemplatePreview({ name: 'Ann' });
		expect(editor.export.json()).toBe(JSON.stringify(editor.store.get(), null, 2));
		const applied = JSON.parse(editor.export.json({ name: 'Bo' })) as CFDocument;
		expect((applied.scenes[0]!.layers[0]!.children[0] as TextNode).text).toBe('Hi Bo {{extra}}');
		expect(() => editor.export.json({ accent: 'red' })).toThrow(expect.objectContaining({ name: 'TemplateError' }) as Error);
	});

	it('png export draws the preview by default, explicit values or the template view, then restores', async () => {
		const { editor, fake } = await makeEditor(template());
		editor.setTemplatePreview({ name: 'Ann' });
		await editor.whenIdle();
		fake.calls.length = 0;
		await editor.export.png();
		expect(fake.calls.filter((call) => call.kind === 'setTemplateValues')).toEqual([]);
		await editor.export.png({ variables: null });
		await editor.export.png({ variables: { accent: '#00ff00' } });
		expect(fake.calls.filter((call) => call.kind === 'setTemplateValues').map((call) => (call as { values: unknown }).values)).toEqual([
			null,
			{ name: 'Ann' },
			{ accent: '#00ff00' },
			{ name: 'Ann' }
		]);
		await expect(editor.export.png({ variables: { accent: 'nope' } })).rejects.toMatchObject({ name: 'TemplateError', code: 'bad_value' });
		expect(fake.templateValues()).toEqual({ name: 'Ann' });

		// strictVariables: false allows lenient rendering even with empty image defaults.
		const emptyImg = doc([scene('s1', 1000, [image('pic', { var: 'photo' })])], {
			variables: { photo: { type: 'image', default: '' } }
		});
		const lenient = await makeEditor(emptyImg);
		await expect(lenient.editor.export.png({ variables: {} })).rejects.toMatchObject({ name: 'TemplateError', code: 'unknown_asset' });
		await expect(lenient.editor.export.png({ variables: {}, strictVariables: false })).resolves.toBeInstanceOf(Blob);
		lenient.editor.destroy();
	});

	it('svg export hands the exporter the document with the values applied', async () => {
		const inputs: SvgExportInput[] = [];
		const { editor } = await makeEditor(template(), {
			svgExporter: async (input) => {
				inputs.push(input);
				return { svg: '<svg/>', warnings: [] };
			}
		});
		await editor.export.svg();
		editor.setTemplatePreview({ name: 'Ann', accent: '#0000ff', photo: 'b' });
		await editor.export.svg();
		await editor.export.svg({ variables: null });
		const nodes = inputs.map((input) => input.document.scenes[0]!.layers[0]!.children);
		expect(inputs[0]!.document).toBe(editor.store.get());
		expect((nodes[1]![0] as TextNode).text).toBe('Hi Ann {{extra}}');
		expect((nodes[1]![1] as ShapeNode).fill).toBe('#0000ff');
		// toSVG (and the fallback rasterizer) resolve the template view of what they get: the preview
		// colour must survive that, not fall back to the default.
		expect((resolveTemplate(inputs[1]!.document, null).scenes[0]!.layers[0]!.children[1] as ShapeNode).fill).toBe('#0000ff');
		expect((nodes[1]![2] as ImageNode).assetId).toBe('b');
		expect(inputs[2]!.document).toBe(editor.store.get());
		await expect(editor.export.svg({ variables: { photo: 'zzz' } })).rejects.toMatchObject({ name: 'TemplateError', code: 'unknown_asset' });
	});

	it('rename carries the preview value and undo/redo of rename or remove keep it', async () => {
		const { editor, fake } = await makeEditor(template());
		editor.setTemplatePreview({ name: 'Ann', unused: 'x' });
		editor.commands.renameVariable('name', 'first');
		expect(editor.getState().templatePreview).toMatchObject({ first: 'Ann' });
		const drawn = () => (resolveTemplate(editor.store.get(), fake.templateValues()).scenes[0]!.layers[0]!.children[0] as TextNode).text;
		expect(drawn()).toBe('Hi Ann {{extra}}');
		expect(editor.undo()).toBe(true);
		expect((editor.store.get().scenes[0]!.layers[0]!.children[0] as TextNode).text).toBe('Hi {{name}} {{extra}}');
		expect(drawn()).toBe('Hi Ann {{extra}}');
		expect(editor.redo()).toBe(true);
		expect(drawn()).toBe('Hi Ann {{extra}}');
		editor.commands.removeVariable('first', { inline: true });
		expect(drawn()).toBe('Hi Guest {{extra}}');
		expect(editor.undo()).toBe(true);
		expect(drawn()).toBe('Hi Ann {{extra}}');
		editor.commands.removeVariable('unused');
		expect(editor.undo()).toBe(true);
		expect(editor.getState().templatePreview).toMatchObject({ unused: 'x' });
	});

	it('commands forward to core with one undo entry each', async () => {
		const { editor } = await makeEditor(template());
		editor.commands.defineVariable('extra', { type: 'text', default: 'more' });
		editor.commands.updateVariable('accent', { default: '#00ff00' });
		editor.commands.bindColorVariable('plain', 'fill', 'accent');
		editor.commands.bindImageVariable('pic', null);
		const children = editor.store.get().scenes[0]!.layers[0]!.children;
		expect((children[3] as ShapeNode).fill).toBe('#00ff00');
		expect((children[2] as ImageNode).assetId).toBe('a');
		expect(editor.store.history().map((entry) => entry.label)).toEqual(['define-variable', 'update-variable', 'bind-variable', 'bind-variable']);
		expect(() => editor.commands.removeVariable('accent')).toThrow(expect.objectContaining({ code: 'in_use' }) as Error);
		expect(editor.insertTemplatePlaceholder('name')).toBe(false);
	});
});

describe('templates panel model (CF-209)', () => {
	it('lists declared rows first, then undeclared names with a suggested type', () => {
		const value = template();
		const rows = templateVariableRows(value);
		expect(rows.map((row) => [row.name, row.def?.type ?? null, row.useCount, row.suggestedType])).toEqual([
			['name', 'text', 1, 'text'],
			['accent', 'color', 1, 'color'],
			['photo', 'image', 1, 'image'],
			['unused', 'text', 0, 'text'],
			['extra', null, 1, 'text']
		]);
		expect(variablesOfType(value, 'color')).toEqual(['accent']);
		expect(defaultVariableValue(value, 'image', 'x')).toBe('a');
		expect(defaultVariableValue(value, 'text', 'headline')).toBe('headline');
	});

	it('reports bindings of a selection, mixed when they differ', () => {
		const value = template();
		expect(colorBinding(value, ['box'], 'fill')).toEqual({ value: 'accent', nodeIds: ['box'] });
		expect(colorBinding(value, ['box', 'plain'], 'fill')).toEqual({ value: 'mixed', nodeIds: ['box', 'plain'] });
		expect(colorBinding(value, ['box'], 'stroke')).toBeUndefined();
		expect(colorBinding(value, ['pic'], 'fill')).toBeUndefined();
		expect(imageBinding(value, ['pic', 'box'])).toEqual({ value: 'photo', nodeIds: ['pic'] });
		expect(imageBinding(value, ['box'])).toBeUndefined();
	});
});
