import { describe, expect, it } from 'vitest';
import {
	TemplateError,
	applyTemplateVariables,
	listTemplateVariables,
	parseDocument,
	type CFDocument,
	type GroupNode,
	type ImageNode,
	type TextNode,
	type TextRun
} from '../src/index.js';
import { doc, identity, rect, scene } from './helpers.js';

function text(id: string, value: string, runs: TextRun[] = []): TextNode {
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
		runs,
		paragraph: { align: 'left', lineHeight: 1.2 },
		base: { fontFamily: 'Inter', fontSize: 32, fontWeight: 400, italic: false, fill: '#ffffff', letterSpacing: 0 }
	};
}

function image(id: string, assetId: ImageNode['assetId']): ImageNode {
	return { id, type: 'image', visible: true, locked: false, transform: { ...identity }, opacity: 1, assetId, width: 10, height: 10, fit: 'cover' };
}

function group(id: string, children: GroupNode['children']): GroupNode {
	return { id, type: 'group', visible: true, locked: false, transform: { ...identity }, opacity: 1, children };
}

const bold = { fontWeight: 700 };
const red = { fill: '#ff0000' };

/** Document with one text node and optional extra variables. */
function textDoc(value: string, runs: TextRun[] = [], variables: CFDocument['variables'] = {}): CFDocument {
	return doc([scene('s1', 1000, [text('t1', value, runs)])], { variables });
}

function textOf(result: CFDocument): TextNode {
	return result.scenes[0]!.layers[0]!.children[0] as TextNode;
}

function apply(value: string, runs: TextRun[], values: Record<string, string>, variables: CFDocument['variables'] = {}): Pick<TextNode, 'text' | 'runs'> {
	const input = textDoc(value, runs, variables);
	expect(parseDocument(input).ok).toBe(true);
	const result = applyTemplateVariables(input, values);
	expect(parseDocument(result).ok).toBe(true);
	const node = textOf(result);
	return { text: node.text, runs: node.runs };
}

function templateError(run: () => unknown): TemplateError {
	try {
		run();
	} catch (error) {
		expect(error).toBeInstanceOf(TemplateError);
		return error as TemplateError;
	}
	throw new Error('expected a TemplateError');
}

const ASSETS: CFDocument['assets'] = {
	img1: { id: 'img1', kind: 'image', src: 'asset:assets/1.png', mime: 'image/png' },
	img2: { id: 'img2', kind: 'image', src: 'asset:assets/2.png', mime: 'image/png' }
};

function imageDoc(values: CFDocument['variables'] = { photo: { type: 'image', default: 'img1' } }): CFDocument {
	return doc([scene('s1', 1000, [image('i1', { var: 'photo' }), image('i2', 'img2')])], { assets: ASSETS, variables: values });
}

describe('listTemplateVariables', () => {
	it('lists declared variables, text placeholders and image refs, sorted and unique', () => {
		const input = doc(
			[
				scene('s1', 1000, [
					text('t1', 'Hi {{name}} and {{ name }}, {{  city.ja-JP_2 }}'),
					group('g1', [text('t2', '{{\tdeep}} {{_x}}')]),
					image('i1', { var: 'photo' })
				]),
				scene('s2', 1000, [text('t3', 'scene two {{ brand }}'), rect('r1')])
			],
			{
				assets: ASSETS,
				variables: { photo: { type: 'image', default: 'img1' }, accent: { type: 'color', default: '#ff0000' }, name: { type: 'text', default: 'X' } }
			}
		);
		expect(listTemplateVariables(input)).toEqual(['_x', 'accent', 'brand', 'city.ja-JP_2', 'deep', 'name', 'photo']);
	});

	it('ignores malformed placeholders', () => {
		const input = textDoc('{{1x}} {{a b}} {name} {{}} {{ -x }} {{ok}}');
		expect(listTemplateVariables(input)).toEqual(['ok']);
	});

	it('returns an empty list for a document without variables', () => {
		expect(listTemplateVariables(doc([scene('s1', 1000, [rect('r1')])]))).toEqual([]);
	});
});

describe('applyTemplateVariables: text (RF-10: templates)', () => {
	it('replaces multiple placeholders in one text and shifts later runs', () => {
		// "Hi {{name}}, from {{ city }}!": name 3..11, ", from " 11..18, city 18..28, "!" 28..29
		const result = apply('Hi {{name}}, from {{ city }}!', [{ start: 11, end: 18, style: red }, { start: 28, end: 29, style: bold }], {
			name: 'Ann',
			city: 'Tokyo'
		});
		expect(result).toEqual({
			text: 'Hi Ann, from Tokyo!',
			runs: [
				{ start: 6, end: 13, style: red },
				{ start: 18, end: 19, style: bold }
			]
		});
	});

	it('grows or shrinks a styled run that contains or equals a placeholder', () => {
		// "Hello {{name}} world": placeholder 6..14
		const result = apply('Hello {{name}} world', [{ start: 0, end: 20, style: bold }], { name: 'Alexandria' });
		expect(result).toEqual({ text: 'Hello Alexandria world', runs: [{ start: 0, end: 22, style: bold }] });
		const exact = apply('Hello {{name}} world', [{ start: 6, end: 14, style: bold }, { start: 15, end: 20, style: red }], { name: 'Al' });
		expect(exact).toEqual({
			text: 'Hello Al world',
			runs: [
				{ start: 6, end: 8, style: bold },
				{ start: 9, end: 14, style: red }
			]
		});
	});

	it('moves run boundaries strictly inside a placeholder to its edges', () => {
		// "ab{{name}}cd": placeholder 2..10 → "abXYZcd", replacement 2..5
		expect(apply('ab{{name}}cd', [{ start: 0, end: 5, style: bold }], { name: 'XYZ' }).runs).toEqual([{ start: 0, end: 5, style: bold }]);
		expect(apply('ab{{name}}cd', [{ start: 4, end: 7, style: bold }], { name: 'XYZ' }).runs).toEqual([{ start: 2, end: 5, style: bold }]);
		expect(apply('ab{{name}}cd', [{ start: 3, end: 12, style: bold }], { name: 'XYZ' }).runs).toEqual([{ start: 2, end: 7, style: bold }]);
		expect(apply('ab{{name}}cd', [{ start: 1, end: 6, style: bold }], { name: 'XYZ' }).runs).toEqual([{ start: 1, end: 5, style: bold }]);
	});

	it('keeps runs sorted and non-overlapping when two runs split one placeholder', () => {
		const split = apply('ab{{name}}cd', [{ start: 0, end: 5, style: bold }, { start: 5, end: 12, style: red }], { name: 'XYZ' });
		expect(split).toEqual({
			text: 'abXYZcd',
			runs: [
				{ start: 0, end: 5, style: bold },
				{ start: 5, end: 7, style: red }
			]
		});
		const swallowed = apply('{{name}}', [{ start: 0, end: 3, style: bold }, { start: 3, end: 8, style: red }], { name: 'Ann' });
		expect(swallowed).toEqual({ text: 'Ann', runs: [{ start: 0, end: 3, style: bold }] });
	});

	it('removes runs that become empty when a placeholder collapses', () => {
		// "a{{x}}b": placeholder 1..6
		const result = apply('a{{x}}b', [{ start: 0, end: 1, style: red }, { start: 1, end: 6, style: bold }, { start: 6, end: 7, style: red }], { x: '' });
		expect(result).toEqual({
			text: 'ab',
			runs: [
				{ start: 0, end: 1, style: red },
				{ start: 1, end: 2, style: red }
			]
		});
		expect(apply('a{{x}}b', [{ start: 0, end: 7, style: bold }], { x: '' })).toEqual({ text: 'ab', runs: [{ start: 0, end: 2, style: bold }] });
	});

	it('handles Japanese and astral replacement values in UTF-16 offsets', () => {
		// "こんにちは、{{name}}さん": placeholder 6..14, "さん" 14..16
		const result = apply('こんにちは、{{name}}さん', [{ start: 6, end: 14, style: bold }, { start: 14, end: 16, style: red }], { name: '山田太郎' });
		expect(result).toEqual({
			text: 'こんにちは、山田太郎さん',
			runs: [
				{ start: 6, end: 10, style: bold },
				{ start: 10, end: 12, style: red }
			]
		});
		const emoji = apply('{{a}}!', [{ start: 5, end: 6, style: red }], { a: '🎉祝' });
		expect(emoji).toEqual({ text: '🎉祝!', runs: [{ start: 3, end: 4, style: red }] });
	});

	it('falls back to the variable default when no value is given', () => {
		const variables: CFDocument['variables'] = { name: { type: 'text', default: 'Guest' } };
		expect(apply('Hi {{ name }}', [], {}, variables).text).toBe('Hi Guest');
		expect(apply('Hi {{ name }}', [], { name: 'Ann' }, variables).text).toBe('Hi Ann');
		expect(apply('Hi {{ name }}', [], { name: '' }, variables).text).toBe('Hi ');
	});

	it('leaves unknown names, including Object.prototype keys, untouched', () => {
		const runs: TextRun[] = [{ start: 0, end: 11, style: bold }];
		expect(apply('{{unknown}} {{name}}', runs, { name: 'Ann' })).toEqual({ text: '{{unknown}} Ann', runs });
		expect(apply('{{ constructor }} {{toString}}', [], {}).text).toBe('{{ constructor }} {{toString}}');
	});

	it('inserts values literally without re-scanning them', () => {
		expect(apply('{{a}} {{b}}', [], { a: '{{b}}', b: '$& $1' }).text).toBe('{{b}} $& $1');
	});

	it('substitutes text inside nested groups and every scene', () => {
		const input = doc([scene('s1', 1000, [group('g1', [group('g2', [text('t1', '{{x}}')])])]), scene('s2', 1000, [text('t2', '<{{x}}>')])]);
		const result = applyTemplateVariables(input, { x: 'ok' });
		const nested = ((result.scenes[0]!.layers[0]!.children[0] as GroupNode).children[0] as GroupNode).children[0] as TextNode;
		expect(nested.text).toBe('ok');
		expect((result.scenes[1]!.layers[0]!.children[0] as TextNode).text).toBe('<ok>');
	});

	it('returns an equal document when nothing matches', () => {
		const input = textDoc('plain text', [{ start: 0, end: 5, style: bold }]);
		expect(applyTemplateVariables(input, { other: 'x' })).toEqual(input);
	});
});

describe('applyTemplateVariables: images', () => {
	it('resolves image variables to the given value or the default', () => {
		const withValue = applyTemplateVariables(imageDoc(), { photo: 'img2' });
		expect((withValue.scenes[0]!.layers[0]!.children[0] as ImageNode).assetId).toBe('img2');
		expect((withValue.scenes[0]!.layers[0]!.children[1] as ImageNode).assetId).toBe('img2');
		const withDefault = applyTemplateVariables(imageDoc(), {});
		expect((withDefault.scenes[0]!.layers[0]!.children[0] as ImageNode).assetId).toBe('img1');
		expect(parseDocument(withValue).ok).toBe(true);
		expect(parseDocument(withDefault).ok).toBe(true);
	});

	it('throws unknown_asset when the resolved id is not an asset', () => {
		const error = templateError(() => applyTemplateVariables(imageDoc(), { photo: 'nope' }));
		expect([error.code, error.name, error.message]).toEqual([
			'unknown_asset',
			'TemplateError',
			'image node "i1": variable "photo" resolved to unknown asset "nope"'
		]);
		expect(templateError(() => applyTemplateVariables(imageDoc(), { photo: '__proto__' })).code).toBe('unknown_asset');
		expect(templateError(() => applyTemplateVariables(imageDoc({ photo: { type: 'image', default: 'missing' } }), {})).code).toBe('unknown_asset');
	});

	it('throws unknown_asset when an undeclared variable has no value', () => {
		const input = imageDoc({});
		const error = templateError(() => applyTemplateVariables(input, {}));
		expect([error.code, error.message]).toEqual(['unknown_asset', 'image node "i1": variable "photo" has no value and no default']);
	});
});

describe('applyTemplateVariables: safety', () => {
	it('never mutates the input', () => {
		const input = doc(
			[scene('s1', 1000, [text('t1', 'Hi {{name}}!', [{ start: 0, end: 11, style: bold }]), image('i1', { var: 'photo' })])],
			{ assets: ASSETS, variables: { photo: { type: 'image', default: 'img1' }, name: { type: 'text', default: 'Guest' } } }
		);
		const before = structuredClone(input);
		const result = applyTemplateVariables(input, { name: '佐藤', photo: 'img2' });
		expect(input).toEqual(before);
		expect(result).not.toBe(input);
		expect(result.scenes[0]).not.toBe(input.scenes[0]);
		expect(textOf(result)).toEqual({ ...text('t1', 'Hi 佐藤!', [{ start: 0, end: 5, style: bold }]) });
		expect(result.variables).toEqual(input.variables);
	});

	it('throws bad_value for non-string values', () => {
		const error = templateError(() => applyTemplateVariables(textDoc('{{n}}'), { n: 5 as unknown as string }));
		expect([error.code, error.message]).toEqual(['bad_value', 'value of "n" must be a string']);
	});

	it('treats undefined and null values as absent and falls back to the default', () => {
		const variables: CFDocument['variables'] = { name: { type: 'text', default: 'Guest' }, pic: { type: 'image', default: 'a1' } };
		const input = doc([scene('s1', 1000, [text('t1', 'Hi {{name}} {{other}}'), image('i1', { var: 'pic' })])], {
			variables,
			assets: { a1: { id: 'a1', kind: 'image', src: 'https://x/a.png', mime: 'image/png' } }
		});
		for (const absent of [undefined, null]) {
			const values = { name: absent, other: absent, pic: absent } as unknown as Record<string, string>;
			const result = applyTemplateVariables(input, values);
			expect(textOf(result).text).toBe('Hi Guest {{other}}');
			expect((result.scenes[0]!.layers[0]!.children[1] as ImageNode).assetId).toBe('a1');
		}
	});

	it('throws bad_value when a text would exceed 20,000 characters', () => {
		const error = templateError(() => applyTemplateVariables(textDoc('x{{n}}'), { n: 'a'.repeat(20_000) }));
		expect([error.code, error.message]).toEqual(['bad_value', 'text of node "t1" would be 20001 characters (max 20000)']);
		expect(textOf(applyTemplateVariables(textDoc('{{n}}'), { n: 'a'.repeat(20_000) })).text.length).toBe(20_000);
	});
});
