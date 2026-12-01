// CF-209: colour variables, template resolution and the variable commands.
import { describe, expect, it } from 'vitest';
import {
	CommandError,
	TemplateError,
	applyTemplateVariables,
	bindColorVariable,
	bindImageVariable,
	createStore,
	createTemplateResolver,
	defineVariable,
	insertPlaceholder,
	listTemplateVariables,
	parseDocument,
	removeVariable,
	renameVariable,
	resolveTemplate,
	setNodeProps,
	setNodesProps,
	setVariableImage,
	templateVariableUses,
	updateVariable,
	variableNameIssue,
	type CFDocument,
	type CommandErrorCode,
	type DocumentStore,
	type GroupNode,
	type ImageNode,
	type Node,
	type PathNode,
	type ShapeNode,
	type TextNode
} from '../src/index.js';
import { doc, identity, rect, scene } from './helpers.js';

function text(id: string, value: string, extra: Partial<TextNode> = {}): TextNode {
	return {
		id,
		type: 'text',
		visible: true,
		locked: false,
		transform: { ...identity },
		opacity: 1,
		width: 400,
		autoHeight: true,
		text: value,
		runs: [],
		paragraph: { align: 'left', lineHeight: 1.2 },
		base: { fontFamily: 'Inter', fontSize: 32, fontWeight: 400, italic: false, fill: '#ffffff', letterSpacing: 0 },
		...extra
	};
}

function image(id: string, assetId: ImageNode['assetId']): ImageNode {
	return { id, type: 'image', visible: true, locked: false, transform: { ...identity }, opacity: 1, assetId, width: 10, height: 10, fit: 'cover' };
}

function path(id: string, extra: Partial<PathNode> = {}): PathNode {
	return { id, type: 'path', visible: true, locked: false, transform: { ...identity }, opacity: 1, d: 'M0 0 L10 10', ...extra };
}

function group(id: string, children: Node[]): GroupNode {
	return { id, type: 'group', visible: true, locked: false, transform: { ...identity }, opacity: 1, children };
}

const ASSETS: CFDocument['assets'] = {
	img1: { id: 'img1', kind: 'image', src: 'asset:assets/1.png', mime: 'image/png' },
	img2: { id: 'img2', kind: 'image', src: 'asset:assets/2.png', mime: 'image/png' }
};

const STROKE = { color: '#000000', width: 2 };

/** A template over two scenes with every kind of use, one of them nested in groups. */
function template(): CFDocument {
	return doc(
		[
			scene('s1', 4000, [
				text('title', 'Hi {{ name }}!', { runs: [{ start: 0, end: 13, style: { fontWeight: 700 } }], colorVars: { fill: 'accent' }, base: { ...text('x', '').base, fill: '#ff0000' } }),
				rect('box', { fill: '#ff0000', stroke: { ...STROKE, color: '#ff0000' }, colorVars: { fill: 'accent', stroke: 'accent' } }),
				image('photo', { var: 'pic' })
			]),
			scene('s2', 4000, [group('g1', [group('g2', [text('deep', '{{name}} / {{name}}'), path('p1', { fill: '#ff0000', colorVars: { fill: 'accent' } })])])])
		],
		{
			assets: ASSETS,
			variables: { name: { type: 'text', default: 'Guest' }, pic: { type: 'image', default: 'img1' }, accent: { type: 'color', default: '#ff0000' } }
		}
	);
}

function makeStore(value: CFDocument = template()): DocumentStore {
	let t = 0;
	return createStore(value, { now: () => (t += 10_000) });
}

function find(document: CFDocument, id: string): Node {
	const stack: Node[] = document.scenes.flatMap((s) => s.layers.flatMap((l) => l.children));
	while (stack.length > 0) {
		const node = stack.shift()!;
		if (node.id === id) return node;
		if (node.type === 'group') stack.push(...node.children);
	}
	throw new Error(`no node ${id}`);
}

function expectValid(value: CFDocument): void {
	const result = parseDocument(structuredClone(value));
	expect(result.ok ? [] : result.issues).toEqual([]);
}

function expectFailure(store: DocumentStore, run: () => unknown, code: CommandErrorCode): void {
	const before = store.get();
	const entries = store.history().length;
	let caught: unknown;
	try {
		run();
	} catch (error) {
		caught = error;
	}
	expect(caught).toBeInstanceOf(CommandError);
	expect((caught as CommandError).code).toBe(code);
	expect(store.get()).toBe(before);
	expect(store.history().length).toBe(entries);
}

/** Run a command, then check one history entry, undo back to the start and redo forward again. */
function roundTrip(store: DocumentStore, run: () => void): CFDocument {
	const before = store.get();
	const entries = store.history().length;
	run();
	const after = store.get();
	expect(after).not.toBe(before);
	expect(store.history().length).toBe(entries + 1);
	expectValid(after);
	store.undo();
	expect(store.get()).toEqual(before);
	store.redo();
	expect(store.get()).toEqual(after);
	return after;
}

function issuesOf(value: CFDocument): string[] {
	const result = parseDocument(value);
	return result.ok ? [] : result.issues.map((issue) => `${issue.path}: ${issue.message}`);
}

describe('schema: colour variables (CF-209)', () => {
	it('accepts the template and keeps old documents valid', () => {
		expectValid(template());
		expectValid(doc([scene('s1', 1000, [rect('r')])], { variables: { odd: { type: 'color', default: 'red' } } }));
	});

	const table: [string, (value: CFDocument) => void, string][] = [
		['undeclared colour variable', (d) => ((find(d, 'box') as ShapeNode).colorVars = { fill: 'nope' }), 'unknown variable "nope"'],
		['binding a text variable', (d) => ((find(d, 'box') as ShapeNode).colorVars = { fill: 'name' }), 'is not a color variable'],
		['colour default that is not a colour', (d) => (d.variables['accent']!.default = 'red'), 'needs a #rrggbb or #rrggbbaa default'],
		['stroke binding without a stroke', (d) => ((find(d, 'p1') as PathNode).colorVars = { stroke: 'accent' }), 'a stroke binding needs a stroke'],
		['image ref to a colour variable', (d) => ((find(d, 'photo') as ImageNode).assetId = { var: 'accent' }), 'is not an image variable'],
		['image ref to an undeclared variable', (d) => ((find(d, 'photo') as ImageNode).assetId = { var: 'nope' }), 'unknown variable "nope"'],
		['text stroke binding', (d) => ((find(d, 'title') as unknown as { colorVars: unknown }).colorVars = { stroke: 'accent' }), 'Unrecognized key'],
		['bad binding name', (d) => ((find(d, 'box') as ShapeNode).colorVars = { fill: '1x' }), 'expected a variable name']
	];
	for (const [label, edit, message] of table) {
		it(`rejects ${label}`, () => {
			const value = template();
			edit(value);
			expect(issuesOf(value).join('\n')).toContain(message);
		});
	}
});

describe('templates: colour variables and resolution (CF-209)', () => {
	it('lists colour bindings and counts every use', () => {
		const value = template();
		expect(listTemplateVariables(value)).toEqual(['accent', 'name', 'pic']);
		expect(Object.fromEntries(templateVariableUses(value))).toEqual({
			accent: { text: 0, image: 0, color: 4 },
			name: { text: 3, image: 0, color: 0 },
			pic: { text: 0, image: 1, color: 0 }
		});
	});

	it('substitutes colour, image and text values and leaves the input untouched', () => {
		const input = template();
		const before = structuredClone(input);
		const out = applyTemplateVariables(input, { accent: '#00ff00aa', pic: 'img2', name: 'Ann' });
		expect(input).toEqual(before);
		expectValid(out);
		expect((find(out, 'box') as ShapeNode).fill).toBe('#00ff00aa');
		expect((find(out, 'box') as ShapeNode).stroke!.color).toBe('#00ff00aa');
		expect((find(out, 'box') as ShapeNode).colorVars).toBeUndefined();
		expect((find(out, 'p1') as PathNode).fill).toBe('#00ff00aa');
		expect((find(out, 'title') as TextNode).base.fill).toBe('#00ff00aa');
		expect((find(out, 'title') as TextNode).text).toBe('Hi Ann!');
		expect((find(out, 'deep') as TextNode).text).toBe('Ann / Ann');
		expect((find(out, 'photo') as ImageNode).assetId).toBe('img2');
	});

	it('applied and previewed colours survive drawing the result again (bindings become literals)', () => {
		for (const out of [applyTemplateVariables(template(), { accent: '#00ff00' }), resolveTemplate(template(), { accent: '#00ff00' })]) {
			for (const again of [resolveTemplate(out, null), resolveTemplate(out, {}), applyTemplateVariables(out, {})]) {
				expect((find(again, 'box') as ShapeNode).fill).toBe('#00ff00');
				expect((find(again, 'box') as ShapeNode).stroke!.color).toBe('#00ff00');
				expect((find(again, 'p1') as PathNode).fill).toBe('#00ff00');
				expect((find(again, 'title') as TextNode).base.fill).toBe('#00ff00');
			}
		}
		// The template view keeps the bindings: it is still the template.
		expect((find(resolveTemplate(template(), null), 'box') as ShapeNode).colorVars).toEqual({ fill: 'accent', stroke: 'accent' });
	});

	it('uses the colour default without a value, even over a stale literal', () => {
		const input = template();
		(find(input, 'box') as ShapeNode).fill = '#123456';
		expect((find(applyTemplateVariables(input, {}), 'box') as ShapeNode).fill).toBe('#ff0000');
		expect((find(resolveTemplate(input, null), 'box') as ShapeNode).fill).toBe('#ff0000');
	});

	it('validates values per declared type', () => {
		const code = (values: Record<string, string>) => {
			try {
				applyTemplateVariables(template(), values);
			} catch (error) {
				expect(error).toBeInstanceOf(TemplateError);
				return (error as TemplateError).code;
			}
			return 'ok';
		};
		expect(code({ accent: 'red' })).toBe('bad_value');
		expect(code({ accent: '#fff' })).toBe('bad_value');
		expect(code({ name: 'x'.repeat(20_001) })).toBe('bad_value');
		expect(code({ pic: 'nope' })).toBe('unknown_asset');
		expect(code({ accent: '#abcdef', pic: 'img2', name: '' })).toBe('ok');
	});

	it('keeps placeholders that name image or colour variables', () => {
		const input = template();
		(find(input, 'deep') as TextNode).text = '{{accent}} {{pic}}';
		expect((find(applyTemplateVariables(input, { accent: '#00ff00' }), 'deep') as TextNode).text).toBe('{{accent}} {{pic}}');
	});

	it('resolveTemplate: the template view keeps text and shares untouched objects', () => {
		const input = template();
		const view = resolveTemplate(input, null);
		expect((find(view, 'title') as TextNode).text).toBe('Hi {{ name }}!');
		expect((find(view, 'photo') as ImageNode).assetId).toBe('img1');
		expect(input.scenes[0]!.layers[0]!.children[0]).toBe(find(input, 'title'));
		expect(view.variables).toBe(input.variables);
		const plain = doc([scene('s1', 1000, [rect('r')])]);
		expect(resolveTemplate(plain, null)).toBe(plain);
	});

	it('resolveTemplate is lenient: bad values fall back to defaults', () => {
		const view = resolveTemplate(template(), { accent: 'red', pic: 'nope', name: 'Bo' });
		expect((find(view, 'box') as ShapeNode).fill).toBe('#ff0000');
		expect((find(view, 'photo') as ImageNode).assetId).toBe('img1');
		expect((find(view, 'title') as TextNode).text).toBe('Hi Bo!');
	});

	it('createTemplateResolver memoises unchanged nodes and drops the memo on new values', () => {
		const resolve = createTemplateResolver();
		const input = template();
		const values = { name: 'Ann' };
		const a = resolve(input, values);
		const b = resolve({ ...input, title: 'changed' }, values);
		expect(find(b, 'title')).toBe(find(a, 'title'));
		const c = resolve(input, { name: 'Bo' });
		expect((find(c, 'title') as TextNode).text).toBe('Hi Bo!');
	});
});

describe('variable commands (CF-209)', () => {
	it('defineVariable declares a variable, one undo step', () => {
		const store = makeStore();
		const after = roundTrip(store, () => defineVariable(store, 'tagline', { type: 'text', default: 'Hello' }));
		expect(after.variables['tagline']).toEqual({ type: 'text', default: 'Hello' });
	});

	it('defineVariable validates name, type, default and uses', () => {
		const store = makeStore();
		expectFailure(store, () => defineVariable(store, '1bad', { type: 'text', default: '' }), 'invalid');
		expectFailure(store, () => defineVariable(store, 'name', { type: 'text', default: '' }), 'invalid');
		expectFailure(store, () => defineVariable(store, 'c', { type: 'color', default: 'red' }), 'invalid');
		expectFailure(store, () => defineVariable(store, 'i', { type: 'image', default: 'nope' }), 'invalid');
		expectFailure(store, () => defineVariable(store, 'x', { type: 'number' as 'text', default: '' }), 'invalid');
		const used = makeStore(doc([scene('s1', 1000, [text('t', '{{headline}}')])]));
		expectFailure(used, () => defineVariable(used, 'headline', { type: 'color', default: '#000000' }), 'in_use');
		defineVariable(used, 'headline', { type: 'text', default: 'News' });
		expect(used.get().variables['headline']!.default).toBe('News');
	});

	it('variableNameIssue follows the placeholder grammar', () => {
		expect(variableNameIssue('a.b-c_1')).toBeUndefined();
		expect(variableNameIssue('_x')).toBeUndefined();
		for (const bad of ['', '1a', 'a b', '{{a}}', 'a'.repeat(81), 'é', '__proto__']) expect(variableNameIssue(bad)).toBeTypeOf('string');
	});

	it('updateVariable changes a colour default and every bound literal in one step', () => {
		const store = makeStore();
		const after = roundTrip(store, () => updateVariable(store, 'accent', { default: '#0000ff' }));
		expect((find(after, 'box') as ShapeNode).fill).toBe('#0000ff');
		expect((find(after, 'box') as ShapeNode).stroke!.color).toBe('#0000ff');
		expect((find(after, 'title') as TextNode).base.fill).toBe('#0000ff');
		expect((find(after, 'p1') as PathNode).fill).toBe('#0000ff');
	});

	it('updateVariable coalesces consecutive edits of one variable', () => {
		let t = 0;
		const store = createStore(template(), { now: () => (t += 10) });
		updateVariable(store, 'name', { default: 'A' });
		updateVariable(store, 'name', { default: 'An' });
		updateVariable(store, 'name', { default: 'Ann' });
		expect(store.history().length).toBe(1);
		store.undo();
		expect(store.get().variables['name']!.default).toBe('Guest');
	});

	it('updateVariable refuses a type change the uses cannot serve and bad defaults', () => {
		const store = makeStore();
		expectFailure(store, () => updateVariable(store, 'name', { type: 'color', default: '#000000' }), 'in_use');
		expectFailure(store, () => updateVariable(store, 'accent', { default: 'blue' }), 'invalid');
		expectFailure(store, () => updateVariable(store, 'nope', { default: 'x' }), 'not_found');
		expectFailure(store, () => updateVariable(store, 'pic', { default: 'nope' }), 'invalid');
		defineVariable(store, 'free', { type: 'text', default: 'x' });
		expectFailure(store, () => updateVariable(store, 'free', { type: 'color' }), 'invalid');
		updateVariable(store, 'free', { type: 'color', default: '#112233' });
		expect(store.get().variables['free']).toEqual({ type: 'color', default: '#112233' });
	});

	it('renameVariable rewrites every use in all scenes and nested groups, one undo step', () => {
		const store = makeStore();
		const after = roundTrip(store, () => renameVariable(store, 'name', 'first_name'));
		expect(Object.keys(after.variables)).toEqual(['first_name', 'pic', 'accent']);
		expect((find(after, 'title') as TextNode).text).toBe('Hi {{ first_name }}!');
		expect((find(after, 'title') as TextNode).runs).toEqual([{ start: 0, end: 19, style: { fontWeight: 700 } }]);
		expect((find(after, 'deep') as TextNode).text).toBe('{{first_name}} / {{first_name}}');
		renameVariable(store, 'accent', 'brand');
		renameVariable(store, 'pic', 'hero');
		const final = store.get();
		expect((find(final, 'box') as ShapeNode).colorVars).toEqual({ fill: 'brand', stroke: 'brand' });
		expect((find(final, 'p1') as PathNode).colorVars).toEqual({ fill: 'brand' });
		expect((find(final, 'title') as TextNode).colorVars).toEqual({ fill: 'brand' });
		expect((find(final, 'photo') as ImageNode).assetId).toEqual({ var: 'hero' });
		expect(listTemplateVariables(final)).toEqual(['brand', 'first_name', 'hero']);
	});

	it('renameVariable refuses taken or invalid names', () => {
		const store = makeStore();
		expectFailure(store, () => renameVariable(store, 'name', 'pic'), 'invalid');
		expectFailure(store, () => renameVariable(store, 'name', 'bad name'), 'invalid');
		expectFailure(store, () => renameVariable(store, 'nope', 'x'), 'not_found');
	});

	it('removeVariable refuses a used variable and removes an unused one', () => {
		const store = makeStore();
		expectFailure(store, () => removeVariable(store, 'name'), 'in_use');
		expectFailure(store, () => removeVariable(store, 'nope'), 'not_found');
		defineVariable(store, 'unused', { type: 'text', default: '' });
		const after = roundTrip(store, () => removeVariable(store, 'unused'));
		expect('unused' in after.variables).toBe(false);
	});

	it('removeVariable with inline writes the default into every use', () => {
		const store = makeStore();
		const after = roundTrip(store, () => {
			removeVariable(store, 'name', { inline: true });
		});
		expect((find(after, 'title') as TextNode).text).toBe('Hi Guest!');
		expect((find(after, 'title') as TextNode).runs).toEqual([{ start: 0, end: 8, style: { fontWeight: 700 } }]);
		expect((find(after, 'deep') as TextNode).text).toBe('Guest / Guest');
		removeVariable(store, 'accent', { inline: true });
		removeVariable(store, 'pic', { inline: true });
		const final = store.get();
		expectValid(final);
		expect((find(final, 'box') as ShapeNode).colorVars).toBeUndefined();
		expect((find(final, 'box') as ShapeNode).fill).toBe('#ff0000');
		expect((find(final, 'photo') as ImageNode).assetId).toBe('img1');
		expect(final.variables).toEqual({});
	});

	it('bindColorVariable binds and unbinds a slot, writing the default as the literal', () => {
		const value = template();
		value.scenes[0]!.layers[0]!.children.push(rect('plain', { fill: '#999999' }), text('caption', 'x'));
		const store = makeStore(value);
		updateVariable(store, 'accent', { default: '#00ff00' });
		const bound = roundTrip(store, () => bindColorVariable(store, 'plain', 'fill', 'accent'));
		expect((find(bound, 'plain') as ShapeNode)).toMatchObject({ fill: '#00ff00', colorVars: { fill: 'accent' } });
		roundTrip(store, () => bindColorVariable(store, 'caption', 'fill', 'accent'));
		expect((find(store.get(), 'caption') as TextNode).base.fill).toBe('#00ff00');
		const unbound = roundTrip(store, () => bindColorVariable(store, 'plain', 'fill', null));
		expect(find(unbound, 'plain')).toMatchObject({ fill: '#00ff00' });
		expect((find(unbound, 'plain') as ShapeNode).colorVars).toBeUndefined();
		const box = roundTrip(store, () => bindColorVariable(store, 'box', 'stroke', null));
		expect((find(box, 'box') as ShapeNode).colorVars).toEqual({ fill: 'accent' });
		expectFailure(store, () => bindColorVariable(store, 'plain', 'stroke', 'accent'), 'invalid');
		expectFailure(store, () => bindColorVariable(store, 'caption', 'stroke', 'accent'), 'invalid');
		expectFailure(store, () => bindColorVariable(store, 'plain', 'fill', 'name'), 'invalid');
		expectFailure(store, () => bindColorVariable(store, 'photo', 'fill', 'accent'), 'invalid');
		expectFailure(store, () => bindColorVariable(store, 'missing', 'fill', 'accent'), 'not_found');
	});

	it('bindImageVariable binds an image node and unbinding keeps the default asset', () => {
		const value = template();
		value.scenes[0]!.layers[0]!.children.push(image('other', 'img2'));
		value.variables['logo'] = { type: 'image', default: '' };
		const store = makeStore(value);
		const bound = roundTrip(store, () => bindImageVariable(store, 'other', 'logo'));
		expect((find(bound, 'other') as ImageNode).assetId).toEqual({ var: 'logo' });
		expect(bound.variables['logo']!.default).toBe('img2');
		const unbound = roundTrip(store, () => bindImageVariable(store, 'photo', null));
		expect((find(unbound, 'photo') as ImageNode).assetId).toBe('img1');
		expectFailure(store, () => bindImageVariable(store, 'other', 'accent'), 'invalid');
		expectFailure(store, () => bindImageVariable(store, 'box', 'logo'), 'invalid');
	});

	it('setVariableImage adds the asset and sets the default in one step', () => {
		const store = makeStore();
		const asset = { id: 'img9', kind: 'image' as const, src: 'data:image/png;base64,AA==', mime: 'image/png' };
		const after = roundTrip(store, () => setVariableImage(store, 'pic', asset));
		expect(after.assets['img9']).toEqual(asset);
		expect(after.variables['pic']!.default).toBe('img9');
		// An asset already in the document is reused, not duplicated.
		const reused = roundTrip(store, () => setVariableImage(store, 'pic', after.assets['img1']!));
		expect(reused.variables['pic']!.default).toBe('img1');
		expect(Object.keys(reused.assets)).toEqual(Object.keys(after.assets));
		expectFailure(store, () => setVariableImage(store, 'pic', { ...asset, src: 'data:image/png;base64,BB==' }), 'invalid');
		expectFailure(store, () => setVariableImage(store, 'accent', asset), 'invalid');
		expectFailure(store, () => setVariableImage(store, 'pic', { ...asset, kind: 'font' } as never), 'invalid');
	});

	it('insertPlaceholder inserts {{name}} like typed text', () => {
		const store = makeStore(doc([scene('s1', 1000, [text('t', 'ab', { runs: [{ start: 0, end: 1, style: { fontWeight: 700 } }] })])]));
		const after = roundTrip(store, () => insertPlaceholder(store, 't', 'who', 1));
		expect(find(after, 't')).toMatchObject({ text: 'a{{who}}b', runs: [{ start: 0, end: 8, style: { fontWeight: 700 } }] });
		insertPlaceholder(store, 't', 'end');
		expect((find(store.get(), 't') as TextNode).text).toBe('a{{who}}b{{end}}');
		expectFailure(store, () => insertPlaceholder(store, 't', 'x', 99), 'invalid');
		expectFailure(store, () => insertPlaceholder(store, 't', 'bad name'), 'invalid');
	});
});

describe('node edits keep colour bindings valid (CF-209)', () => {
	it('removing a bound stroke drops its binding (setNodeProps and setNodesProps)', () => {
		const single = makeStore();
		const after = roundTrip(single, () => setNodeProps(single, 'box', { stroke: undefined }));
		expect((find(after, 'box') as ShapeNode).stroke).toBeUndefined();
		expect((find(after, 'box') as ShapeNode).colorVars).toEqual({ fill: 'accent' });

		const multi = makeStore();
		const edited = roundTrip(multi, () =>
			setNodesProps(multi, [
				{ id: 'box', patch: { stroke: undefined } },
				{ id: 'p1', patch: { stroke: undefined } }
			])
		);
		expect((find(edited, 'box') as ShapeNode).colorVars).toEqual({ fill: 'accent' });
		// A stroke-only binding goes away entirely.
		const strokeOnly = makeStore();
		bindColorVariable(strokeOnly, 'box', 'fill', null);
		const plain = roundTrip(strokeOnly, () => setNodesProps(strokeOnly, [{ id: 'box', patch: { stroke: undefined } }]));
		expect((find(plain, 'box') as ShapeNode).colorVars).toBeUndefined();
	});

	it('refuses colorVars patches parseDocument would reject', () => {
		const store = makeStore();
		for (const run of [
			() => setNodesProps(store, [{ id: 'box', patch: { colorVars: { fill: 'nope' } } }]),
			() => setNodeProps(store, 'box', { colorVars: { fill: 'nope' } }),
			() => setNodeProps(store, 'box', { colorVars: { fill: 'name' } }),
			() => setNodesProps(store, [{ id: 'p1', patch: { colorVars: { stroke: 'accent' } } }]),
			() => setNodeProps(store, 'box', { stroke: undefined, colorVars: { stroke: 'accent' } }),
			() => setNodeProps(store, 'photo', { colorVars: { fill: 'accent' } })
		]) {
			expectFailure(store, run, 'invalid');
		}
		const ok = roundTrip(store, () => setNodesProps(store, [{ id: 'p1', patch: { colorVars: { fill: 'accent' } } }]));
		expect((find(ok, 'p1') as PathNode).colorVars).toEqual({ fill: 'accent' });
	});

	it('a used image variable cannot lose its default image', () => {
		const store = makeStore();
		expectFailure(store, () => updateVariable(store, 'pic', { default: '' }), 'invalid');
		// Unused, "" (no image yet) stays allowed.
		defineVariable(store, 'spare', { type: 'image', default: 'img1' });
		roundTrip(store, () => updateVariable(store, 'spare', { default: '' }));
	});
});
