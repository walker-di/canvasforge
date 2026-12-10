// CF-207 toSVG in Node (no DOM): XML snapshots per node type and feature, determinism, output
// safety with hostile documents, option errors and asset loading. Pixel parity with the renderer is
// in parity.browser.test.ts / text-parity.browser.test.ts.
import { applyTemplateVariables, createFixedMeasurer, parseXml, resolveTemplate, sanitizeSvgDetailed, type AssetRef, type Node, type TextStyle, type XmlElement } from '@canvasforge/core';
import { describe, expect, it, vi } from 'vitest';
import { SvgExportError, createOpenTypeMeasurer, documentFontFaces, toSVG, toSVGDetailed, type ToSvgOptions } from '../src/index.js';
import { scopeStylesheet } from '../src/embed.js';
import { interRegular, notoJp } from './fonts.js';
import { ICON_SVG, PICTURE_PNG, VECTOR_FIXTURES, dataUrl, doc, group, image, imageAsset, layer, path, scene, shape, single, svgAsset, svgNode, textNode } from './fixtures.js';

const measurer = createFixedMeasurer();

/** Every element of a parsed tree, depth first. */
function elements(root: XmlElement): XmlElement[] {
	const out: XmlElement[] = [root];
	for (const child of root.children) if (child.kind === 'element') out.push(...elements(child));
	return out;
}

/**
 * The structural safety contract of an export: parses as XML, `sanitizeSvg` removes nothing drawn,
 * unique ids, no script/handlers/foreignObject/external references, `xmlns` only, sized root.
 */
function expectSafe(svg: string): void {
	const root = parseXml(svg);
	expect(root.name).toBe('svg');
	const names = root.attributes.map((attribute) => attribute.name);
	expect(names.slice(0, 4)).toEqual(['xmlns', 'width', 'height', 'viewBox']);
	// sanitizeSvg drops data-* annotations (data-cf-node, data-canvasforge-placeholder); everything
	// drawn must survive it untouched.
	const { removed } = sanitizeSvgDetailed(svg.replace(/ data-[a-z-]+="[^"]*"/gu, ''));
	expect(removed, 'sanitizeSvg removed nothing drawn').toEqual({ elements: 0, attributes: 0, styles: 0 });
	const ids = new Set<string>();
	for (const element of elements(root)) {
		expect(['script', 'foreignObject', 'iframe', 'object', 'embed']).not.toContain(element.name);
		for (const attribute of element.attributes) {
			expect(attribute.name.toLowerCase().startsWith('on'), `${element.name} ${attribute.name}`).toBe(false);
			if (attribute.name.startsWith('xmlns')) expect(element === root && attribute.name === 'xmlns', 'only the root xmlns').toBe(true);
			if (attribute.name === 'id') {
				expect(ids.has(attribute.value), `duplicate id ${attribute.value}`).toBe(false);
				ids.add(attribute.value);
			}
			if (attribute.name === 'href' || attribute.name === 'xlink:href') expect(attribute.value).toMatch(/^(?:#|data:image\/(?:png|jpeg|gif|webp);base64,)/u);
			for (const match of attribute.value.matchAll(/url\(\s*["']?([^"')]*)/gu)) expect(match[1]).toMatch(/^(?:#|data:)/u);
		}
	}
	expect(svg).not.toMatch(/<script|javascript:|<foreignObject|https?:\/\/(?!www\.w3\.org\/2000\/svg")/iu);
}

describe('toSVG snapshots (one per node type and feature)', () => {
	for (const fixture of VECTOR_FIXTURES) {
		it(fixture.id, async () => {
			const { svg, warnings } = await toSVGDetailed(fixture.doc, 's1', { localMs: fixture.localMs ?? 0 });
			expect(warnings).toEqual([]);
			expectSafe(svg);
			expect(svg).toMatchSnapshot();
		});
	}

	it('text: runs, decorations, run backgrounds, alignment and escaping (fixed measurer)', async () => {
		const document = single([
			textNode(
				't',
				'Hello <world> & "friends"\nsecond line',
				{ fontSize: 20 },
				{
					width: 160,
					paragraph: { align: 'center', lineHeight: 1.25 },
					runs: [
						{ start: 0, end: 5, style: { fontWeight: 700, underline: true } },
						{ start: 6, end: 13, style: { background: '#fde047', strike: true, fill: '#1d4ed8' } }
					]
				},
				{ x: 4, y: 8 }
			),
			textNode('j', 'justified words spread across the line width', { fontSize: 12 }, { width: 150, paragraph: { align: 'justify', lineHeight: 1.2 } }, { x: 4, y: 80 })
		]);
		const { svg, warnings } = await toSVGDetailed(document, 's1', { measurer });
		expect(warnings).toEqual([]);
		expectSafe(svg);
		expect(svg).toContain('Hello');
		expect(svg).toContain('>&lt;world&gt;<');
		expect(svg).toContain('> &amp;<');
		expect(svg).toMatchSnapshot();
	});

	it('typewriter effect: only the revealed graphemes', async () => {
		const document = single([textNode('t', 'abcdefghij', { fontSize: 20 }, { effects: [{ phase: 'in', preset: 'typewriter', durationMs: 1000 }] })]);
		const half = await toSVG(document, 's1', { measurer, localMs: 500 });
		expect(half).toContain('>abcde<');
		expect(half).not.toContain('abcdef');
		expect(await toSVG(document, 's1', { measurer, localMs: 0 })).not.toContain('<text');
	});

	it('placeholders: labelled, titled and reported for video and chroma-keyed nodes; audio skipped', async () => {
		const base = { visible: true, locked: false, opacity: 1, transform: { x: 0, y: 0, scaleX: 1, scaleY: 1, rotation: 0, skewX: 0, skewY: 0, anchorX: 0, anchorY: 0 } };
		const nodes = [
			{ ...base, id: 'vid', type: 'video', assetId: 'v', width: 40, height: 30, trimInMs: 0, playbackRate: 1, loop: false, volume: 1, muted: true },
			{ ...base, id: 'snd', type: 'audio', assetId: 'a', trimInMs: 0, volume: 1, loop: false },
			image('keyed', 'pic', { filters: [{ type: 'chroma_key', color: '#00ff00', similarity: 0.3, smoothness: 0.1, spill: 0.1 }] }, { x: 50 })
		] as unknown as Node[];
		const { svg, warnings } = await toSVGDetailed(single(nodes, { assets: { pic: imageAsset('pic') } }), 's1');
		expect(warnings.map((warning) => [warning.nodeId, warning.type, warning.reason])).toEqual([
			['vid', 'video', 'not_expressible'],
			['keyed', 'image', 'not_expressible']
		]);
		expect(svg.match(/data-canvasforge-placeholder/gu)).toHaveLength(2);
		expect(svg).toMatch(/<title>[^<]*video[^<]*<\/title>/u);
		expect(svg).not.toContain('snd');
		expectSafe(svg);
		expect(svg).toMatchSnapshot();
	});

	it('procedural nodes (CF-307): vector shapes from the shared primitives, deterministic, particles clipped to the box', async () => {
		const base = { visible: true, locked: false, opacity: 1, transform: { x: 0, y: 0, scaleX: 1, scaleY: 1, rotation: 0, skewX: 0, skewY: 0, anchorX: 0, anchorY: 0 } };
		const nodes = [
			{ ...base, id: 'chart', type: 'procedural', width: 120, height: 80, preset: 'bar-chart', seed: 1, params: { values: '1, 3, 2', labels: 'a, b, c', growMs: 0 } },
			{ ...base, id: 'dots', type: 'procedural', width: 60, height: 60, preset: 'particles', seed: 2, params: { count: 12 }, opacity: 0.5 },
			{ ...base, id: 'bars', type: 'procedural', width: 80, height: 40, preset: 'spectrum', seed: 3, params: { bars: 4, shape: 'bars' } },
			{ ...base, id: 'wave', type: 'procedural', width: 80, height: 40, preset: 'spectrum', seed: 3, params: { bars: 4, shape: 'wave' } }
		] as unknown as Node[];
		const document = single(nodes, {}, { durationMs: 3000 });
		const { svg, warnings } = await toSVGDetailed(document, 's1', { measurer, localMs: 1500 });
		expect(warnings).toEqual([]);
		expect(svg).not.toContain('data-canvasforge-placeholder');
		expect(svg.match(/<rect /gu)!.length).toBeGreaterThanOrEqual(3 + 1 + 4);
		expect(svg).toContain('<circle ');
		expect(svg).toContain('<polyline ');
		expect(svg).toMatch(/<text [^>]*text-anchor="middle"[^>]*>a<\/text>/u);
		expect(svg).toMatch(/<clipPath id="[^"]+" clipPathUnits="userSpaceOnUse"><rect width="60" height="60"\/><\/clipPath>/u);
		// The labelled chart is clipped too (a label wider than its slot stays in the box), the spectra are not.
		expect(svg).toMatch(/<clipPath id="[^"]+" clipPathUnits="userSpaceOnUse"><rect width="120" height="80"\/><\/clipPath>/u);
		expect(svg.match(/<clipPath /gu)).toHaveLength(2);
		expect(svg).toMatch(/clip-path="url\(#[^)]+\)"/u);
		expectSafe(svg);
		expect(await toSVG(document, 's1', { measurer, localMs: 1500 })).toBe(svg);
		expect(await toSVG(document, 's1', { measurer, localMs: 400 })).not.toBe(svg);
		expect(svg).toMatchSnapshot();
	});

	it('procedural nodes: empty or zero-size nodes draw nothing', async () => {
		const base = { visible: true, locked: false, opacity: 1, transform: { x: 0, y: 0, scaleX: 1, scaleY: 1, rotation: 0, skewX: 0, skewY: 0, anchorX: 0, anchorY: 0 } };
		const nodes = [
			{ ...base, id: 'empty', type: 'procedural', width: 120, height: 80, preset: 'bar-chart', seed: 1, params: { values: '' } },
			{ ...base, id: 'flat', type: 'procedural', width: 0, height: 60, preset: 'particles', seed: 2, params: {} }
		] as unknown as Node[];
		const { svg, warnings } = await toSVGDetailed(single(nodes), 's1', { measurer });
		expect(warnings).toEqual([]);
		// Only the scene background is drawn.
		expect(svg.match(/<(rect|circle|polyline|text) /gu)).toHaveLength(1);
		expectSafe(svg);
	});

	it('rasterize: the callback draws non-expressible nodes over their box; failures fall back to placeholders', async () => {
		const document = single([image('keyed', 'pic', { width: 30, height: 20, filters: [{ type: 'chroma_key', color: '#00ff00', similarity: 0.3, smoothness: 0.1, spill: 0.1 }] }, { x: 5, y: 6 })], {
			assets: { pic: imageAsset('pic') }
		});
		const rasterize = vi.fn(async () => dataUrl('image/png', PICTURE_PNG));
		const ok = await toSVGDetailed(document, 's1', { rasterize, localMs: 120 });
		expect(rasterize).toHaveBeenCalledWith('keyed', { sceneId: 's1', localMs: 120, box: { x: 0, y: 0, width: 30, height: 20 }, scale: 1 });
		expect(ok.warnings).toEqual([]);
		expect(ok.svg).toContain('<image ');
		expectSafe(ok.svg);
		for (const bad of [async () => 'javascript:alert(1)', async () => 'https://example.com/a.png', async () => Promise.reject(new Error('boom'))]) {
			const failed = await toSVGDetailed(document, 's1', { rasterize: bad });
			expect(failed.warnings.map((warning) => warning.reason)).toEqual(['rasterize_failed']);
			expect(failed.svg).toContain('data-canvasforge-placeholder');
			expectSafe(failed.svg);
		}
	});

	it('rasterize: request.scale is the output px per node px (node and group scale, camera zoom, output size)', async () => {
		const keyed = (id: string, transform = {}): Node => image(id, 'pic', { width: 30, height: 20, filters: [{ type: 'chroma_key', color: '#00ff00', similarity: 0.3, smoothness: 0.1, spill: 0.1 }] }, transform);
		const document = doc([scene('s1', [layer('l', [keyed('plain'), keyed('scaled', { scaleX: 2, scaleY: 0.5 }), group('g', [keyed('inner', { scaleX: 1.5, scaleY: 1.5 })], {}, { scaleX: 2, scaleY: 2 })])], { camera: { rect: { x: 0, y: 0, w: 0.5, h: 0.5 } } as never })], {
			assets: { pic: imageAsset('pic') }
		});
		const scales = new Map<string, number>();
		const rasterize = async (nodeId: string, request: { scale: number }): Promise<string> => {
			scales.set(nodeId, request.scale);
			return dataUrl('image/png', PICTURE_PNG);
		};
		await toSVGDetailed(document, 's1', { rasterize });
		expect(Object.fromEntries(scales)).toEqual({ plain: 1, scaled: 2, inner: 3 });
		// Through the camera (half the scene: x2) and an output twice the scene size (x2).
		await toSVGDetailed(document, 's1', { rasterize, camera: true, width: 320, height: 240 });
		expect(Object.fromEntries(scales)).toEqual({ plain: 4, scaled: 8, inner: 12 });
	});

	it('camera, size override, transparent background and guide layers', async () => {
		const document = doc([
			scene('s1', [layer('l', [shape('r', 'rect', { width: 80, height: 60 }, { x: 10, y: 10 })]), layer('g', [shape('guide', 'rect', { fill: '#00ffff' })], { role: 'guide' })], {
				camera: { rect: { x: 0.25, y: 0.25, w: 0.5, h: 0.5 } } as never
			})
		]);
		const plain = await toSVG(document, 's1');
		expect(plain).not.toContain('guide');
		const all = await toSVG(document, 's1', { camera: true, includeGuides: true, width: 320, height: 240, background: false });
		expect(all).toContain('data-cf-node="guide"');
		expect(all).toMatch(/^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg" width="320" height="240" viewBox="0 0 160 120" preserveAspectRatio="none">/u);
		expect(all).toContain('<g transform="matrix(2 0 0 2 -80 -60)">');
		expectSafe(all);
		expect(all).toMatchSnapshot();
	});

	it('variables: template text and image variables', async () => {
		const document = single([textNode('t', 'Hi {{name}}', { fontSize: 16 }), image('img', 'pic', { variable: 'photo' } as never, { y: 40 })], {
			assets: { pic: imageAsset('pic'), alt: imageAsset('alt', PICTURE_PNG, { name: 'alt' } as never) },
			variables: { name: { type: 'text', default: 'there' }, photo: { type: 'image', default: 'pic' } } as never
		});
		const svg = await toSVG(document, 's1', { measurer, variables: { name: 'Ada' } });
		expect(svg).toContain('>Hi Ada<');
		expectSafe(svg);
	});

	it('variables: colour variables with and without values (CF-209)', async () => {
		// Literals are stale on purpose: the binding wins, as in the renderer.
		const document = single(
			[
				shape('box', 'rect', { fill: '#ff0000', stroke: { color: '#ff0000', width: 2 }, colorVars: { fill: 'accent', stroke: 'edge' } }),
				textNode('t', 'Hi {{name}}', { fontSize: 16, fill: '#ff0000' }, { colorVars: { fill: 'accent' } }, { y: 40 })
			],
			{
				variables: {
					accent: { type: 'color', default: '#00ff00' },
					edge: { type: 'color', default: '#0000ff80' },
					name: { type: 'text', default: 'there' }
				}
			}
		);
		const plain = await toSVG(document, 's1', { measurer });
		expect(plain).toContain('#00ff00');
		expect(plain).toContain('#0000ff');
		expect(plain).not.toContain('#ff0000');
		expect(plain).toContain('Hi {{name}}');
		const filled = await toSVG(document, 's1', { measurer, variables: { accent: '#123456', edge: '#abcdef', name: 'Ada' } });
		expect(filled).toContain('#123456');
		expect(filled).toContain('#abcdef');
		expect(filled).not.toContain('#00ff00');
		expect(filled).toContain('>Hi Ada<');
		expectSafe(filled);
		// A document that already has values applied (the editor's export.svg with a preview, a
		// render-server after applyTemplateVariables) keeps them: the template view must not reset
		// the applied colours to the defaults.
		const values = { accent: '#123456', edge: '#abcdef' };
		for (const applied of [resolveTemplate(document, values), applyTemplateVariables(document, values)]) {
			const out = await toSVG(applied, 's1', { measurer });
			expect(out).toContain('#123456');
			expect(out).toContain('#abcdef');
			expect(out).not.toContain('#00ff00');
		}
		await expect(toSVG(document, 's1', { measurer, variables: { accent: 'green' } })).rejects.toMatchObject({ name: 'TemplateError', code: 'bad_value' });
	});
});

describe('determinism (RF-05: toSVG from the document)', () => {
	it('byte-identical output for the same input', async () => {
		for (const fixture of VECTOR_FIXTURES) {
			const a = await toSVG(fixture.doc, 's1', { localMs: fixture.localMs ?? 0 });
			const b = await toSVG(structuredClone(fixture.doc), 's1', { localMs: fixture.localMs ?? 0 });
			expect(b).toBe(a);
		}
	});

	it('ids derive from node ids: unrelated edits keep the other nodes byte-identical', async () => {
		const fixture = VECTOR_FIXTURES.find((candidate) => candidate.id === 'masks') as (typeof VECTOR_FIXTURES)[number];
		const before = await toSVG(fixture.doc, 's1');
		const edited = structuredClone(fixture.doc);
		(edited.scenes[0]?.layers[0]?.children as Node[]).unshift(shape('new', 'rect', { fill: { type: 'linear', angle: 10, stops: [{ offset: 0, color: '#000000' }, { offset: 1, color: '#ffffff' }] } }));
		const after = await toSVG(edited, 's1');
		const ids = (svg: string): string[] => [...svg.matchAll(/ id="([^"]+)"/gu)].map((match) => match[1] as string);
		for (const id of ids(before)) expect(ids(after)).toContain(id);
	});

	it('numbers: fixed decimals, never exponents', async () => {
		const svg = await toSVG(single([shape('tiny', 'rect', { width: 1e-9, height: 3.141592653589793e3 }, { x: 1e21, y: -0.00000001, rotation: 1e-7 })]), 's1');
		expect(svg).not.toMatch(/\d[eE][+-]?\d/u);
		expect(svg).not.toContain('NaN');
		expect(svg).not.toContain('Infinity');
	});
});

describe('repeated pictures (CF-505)', () => {
	it('embeds a raster asset once however many image nodes show it; each node is a <use> with its own frame and tint', async () => {
		const nodes = Array.from({ length: 40 }, (_, i) => image(`pic-${i}`, 'pic', { width: 20 + i, height: 15, fit: i % 2 ? 'cover' : 'contain', ...(i === 3 ? { tint: '#80c0ff' } : {}) }, { x: i * 3, y: i * 2 }));
		const document = single([...nodes, image('other', 'pic2')], { assets: { pic: imageAsset('pic'), pic2: imageAsset('pic2') } });
		const { svg, warnings } = await toSVGDetailed(document, 's1', { localMs: 0 });
		expect(warnings).toEqual([]);
		expectSafe(svg);
		const base64 = (await import('node:buffer')).Buffer.from(PICTURE_PNG).toString('base64');
		// One copy of the bytes per asset (pic and pic2 hold the same picture), not one per node.
		expect(svg.split(base64).length - 1).toBe(2);
		expect(svg.match(/<image /gu)?.length).toBe(2);
		expect(svg.match(/<use /gu)?.length).toBe(41);
		// The tint stays on its own node.
		expect(svg.match(/<use [^>]*filter="url\(#/gu)?.length).toBe(1);
		// The page is a few kB per node, not a picture per node.
		expect(svg.length).toBeLessThan(2 * base64.length + 41 * 400);
	});
});

describe('output safety with hostile documents', () => {
	const hostile = '"><script>alert(1)</script><svg onload="alert(1)" a=\'';
	const hostileSvg = [
		'<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" viewBox="0 0 10 10" onload="alert(1)">',
		'<script>alert(1)</script>',
		'<style>rect{fill:#ff0000} @import url(https://evil.example/x.css); .a{background:url(https://evil.example/t.png)}</style>',
		'<foreignObject><div xmlns="http://www.w3.org/1999/xhtml">x</div></foreignObject>',
		'<image href="https://evil.example/i.png" width="10" height="10"/>',
		'<use xlink:href="https://evil.example/s.svg#a"/>',
		'<a href="javascript:alert(1)"><rect id="r" class="a" width="10" height="10" onclick="alert(1)"/></a>',
		'</svg>'
	].join('');

	it('escapes every document string and keeps the markup safe', async () => {
		const document = doc(
			[
				scene(
					's1',
					[
						layer(hostile, [
							shape(hostile, 'rect', { fill: '#ff0000', name: hostile } as never),
							path('p', 'M0 0L10 10"/><script>alert(1)</script>', { fill: '#000000' }),
							textNode('t', hostile, { fontFamily: `${hostile}; } * { fill: url(https://evil.example)`, fill: '#000000' }),
							image('img', 'remote'),
							image('img2', 'js'),
							svgNode('svg', 'bad'),
							group('g', [shape('child', 'ellipse', { fill: 'url(https://evil.example)' as never })])
						])
					],
					{ name: hostile }
				)
			],
			{
				title: hostile,
				assets: {
					remote: { id: 'remote', kind: 'image', src: 'https://evil.example/i.png', mime: 'image/png' },
					js: { id: 'js', kind: 'image', src: 'javascript:alert(1)', mime: 'image/png' },
					bad: svgAsset('bad', hostileSvg)
				}
			}
		);
		const { svg, warnings } = await toSVGDetailed(document, 's1', { measurer });
		expectSafe(svg);
		expect(svg).not.toContain('<script');
		// No reference to the hostile host survives (a font family keeps only its letters, as plain text).
		expect(svg).not.toContain('//evil.example');
		// Hostile names and text survive only as escaped character data (expectSafe checks every attribute name).
		expect(svg).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
		expect(warnings.map((warning) => [warning.nodeId, warning.reason])).toEqual(
			expect.arrayContaining([
				['p', 'path_invalid'],
				['img', 'asset_unavailable'],
				['img2', 'asset_unavailable']
			])
		);
		// The hostile svg asset still draws its rect, sanitised and scoped (ids prefixed; class names stay,
		// every selector being scoped under the asset's root id).
		expect(svg).toMatch(/<rect id="cf-svg-[0-9a-f]+-svg-r" class="a"/u);
	});

	it('scopes svg asset ids, classes, references and <style> selectors per node', async () => {
		const document = single(
			[svgNode('a', 'styled', { mode: 'texture' }), svgNode('b', 'styled', { mode: 'texture' }, { x: 60 })],
			{ assets: { styled: svgAsset('styled', '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><defs><linearGradient id="g"><stop offset="0" stop-color="#ff0000"/></linearGradient></defs><style>.st0{fill:url(#g)} rect{stroke:#000000}</style><rect class="st0" width="10" height="10"/></svg>') } }
		);
		const svg = await toSVG(document, 's1');
		expectSafe(svg);
		const ids = [...svg.matchAll(/ id="([^"]+)"/gu)].map((match) => match[1]);
		expect(new Set(ids).size).toBe(ids.length);
		expect(svg).not.toMatch(/[ "]id="g"/u);
		expect(svg).not.toMatch(/url\(#g\)/u);
		// Type selectors are scoped under the node's root id, so they cannot style the rest of the export.
		expect(svg).not.toMatch(/(?:^|[}>])\s*rect\s*\{/u);
	});

	it('keeps attribute selectors on class and id matching after scoping; leaves out id substring selectors it cannot scope', async () => {
		const markup =
			'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><style>rect[class~="st0"]{fill:#16a34a} rect[id="r1"]{stroke:#2563eb} rect[id^=r]{stroke-width:2} rect[id$="-x"]{opacity:0.5} rect[id*="r1"]{stroke-opacity:0.5}</style><rect id="r1" class="st0" width="10" height="10"/></svg>';
		const { svg, warnings } = await toSVGDetailed(single([svgNode('n', 'styled', { mode: 'texture' })], { assets: { styled: svgAsset('styled', markup) } }), 's1');
		expectSafe(svg);
		const root = /<svg id="(cf-n-[0-9a-f]+-svg)"/u.exec(svg)?.[1] as string;
		expect(svg).toContain(`<rect id="${root}-r1" class="st0"`);
		expect(svg).toContain(`#${root} rect[class~="st0"]{fill:#16a34a}`);
		expect(svg).toContain(`#${root} rect[id="${root}-r1"]{stroke:#2563eb}`);
		expect(svg).toContain(`#${root} rect[id^="${root}-r"]{stroke-width:2}`);
		// A suffix or substring that does not reach into the prefix keeps matching as before.
		expect(svg).toContain(`#${root} rect[id*="r1"]{stroke-opacity:0.5}`);
		// "-x" could match the prefix's own hyphen: left out and reported.
		expect(svg).not.toContain('id$=');
		expect(warnings.map((warning) => [warning.nodeId, warning.reason])).toEqual([['n', 'asset_style_dropped']]);
	});

	it('never lets an embedded asset id equal an id the export generates (crafted document)', async () => {
		// The shape's id is chosen so its gradient id equals the asset's gradient id under the first prefix.
		const svgRoot = (await toSVG(single([svgNode('o', 'icon')], { assets: { icon: svgAsset('icon', ICON_SVG) } }), 's1')).match(/<svg id="([^"]+)"/u)?.[1] as string;
		const shapeId = `${svgRoot.slice(3)}-foo`;
		const shapeGradient = (await toSVG(single([shape(shapeId, 'rect', { fill: { type: 'linear', stops: [{ offset: 0, color: '#ff0000' }, { offset: 1, color: '#0000ff' }] } })]), 's1')).match(/<linearGradient id="([^"]+)"/u)?.[1] as string;
		const assetGradient = shapeGradient.slice(`${svgRoot}-`.length);
		const asset = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><defs><linearGradient id="${assetGradient}"><stop offset="0" stop-color="#00ff00"/><stop offset="1" stop-color="#00aa00"/></linearGradient></defs><rect width="10" height="10" fill="url(#${assetGradient})"/></svg>`;
		for (const order of [
			[svgNode('o', 'crafted', { mode: 'texture' }), shape(shapeId, 'rect', { fill: { type: 'linear', stops: [{ offset: 0, color: '#ff0000' }, { offset: 1, color: '#0000ff' }] } })],
			[shape(shapeId, 'rect', { fill: { type: 'linear', stops: [{ offset: 0, color: '#ff0000' }, { offset: 1, color: '#0000ff' }] } }), svgNode('o', 'crafted', { mode: 'texture' })]
		]) {
			const svg = await toSVG(single(order as Node[], { assets: { crafted: svgAsset('crafted', asset) } }), 's1');
			// expectSafe fails on any duplicate id; the asset's rect still points at the asset's own gradient.
			expectSafe(svg);
			const nested = svg.slice(svg.indexOf(`<svg id="${svgRoot}"`));
			const reference = /<rect width="10" height="10" fill="url\(#([^)]+)\)"/u.exec(nested)?.[1] as string;
			expect(nested).toContain(`<linearGradient id="${reference}"><stop offset="0" stop-color="#00ff00"/>`);
			expect(svg.split(`id="${reference}"`)).toHaveLength(2);
		}
	});

	it('draws a placeholder (asset_invalid) for an svg asset that would nest deeper than parseXml reads once embedded', async () => {
		const nested = (levels: number): string => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10">${'<g>'.repeat(levels)}<rect width="10" height="10" fill="#ff0000"/>${'</g>'.repeat(levels)}</svg>`;
		const build = (levels: number) => single([group('g1', [group('g2', [svgNode('o', 'deep')])])], { assets: { deep: svgAsset('deep', nested(levels)) } });
		// The asset alone is acceptable; inside root > layer > g1 > g2 > o it reaches depth 64 at 57 levels.
		const fits = await toSVGDetailed(build(57), 's1');
		expect(fits.warnings).toEqual([]);
		expectSafe(fits.svg);
		for (const levels of [58, 62]) {
			const { svg, warnings } = await toSVGDetailed(build(levels), 's1');
			expect(warnings.map((warning) => [warning.nodeId, warning.reason])).toEqual([['o', 'asset_invalid']]);
			expect(svg).toContain('data-canvasforge-placeholder="svg"');
			expectSafe(svg);
		}
	});

	it('never fetches: non-data sources go through loadAsset only', async () => {
		const fetchSpy = vi.spyOn(globalThis, 'fetch');
		const remote: AssetRef = { id: 'pic', kind: 'image', src: 'asset:pic.png', mime: 'image/png' };
		const remoteSvg: AssetRef = { id: 'ico', kind: 'svg', src: 'https://cdn.example/ico.svg', mime: 'image/svg+xml' };
		const document = single([image('img', 'pic'), svgNode('icon', 'ico', {}, { x: 70 })], { assets: { pic: remote, ico: remoteSvg } });
		const none = await toSVGDetailed(document, 's1');
		expect(none.warnings.map((warning) => warning.reason)).toEqual(['asset_unavailable', 'asset_unavailable']);
		const loadAsset = vi.fn(async (asset: AssetRef) => (asset.id === 'pic' ? PICTURE_PNG : dataUrl('image/svg+xml', new TextEncoder().encode(ICON_SVG))));
		const loaded = await toSVGDetailed(document, 's1', { loadAsset });
		expect(loaded.warnings).toEqual([]);
		expect(loadAsset.mock.calls.map(([asset]) => asset.id)).toEqual(['pic', 'ico']);
		expect(loaded.svg).toContain('data:image/png;base64,');
		expect(loaded.svg).not.toContain('asset:pic.png');
		expect(loaded.svg).not.toContain('cdn.example');
		const invalid = await toSVGDetailed(document, 's1', { loadAsset: async () => new Uint8Array([1, 2, 3]) });
		expect(invalid.warnings.map((warning) => warning.reason)).toEqual(['asset_invalid', 'asset_invalid']);
		expect(fetchSpy).not.toHaveBeenCalled();
		fetchSpy.mockRestore();
	});
});

describe('errors', () => {
	const textDoc = single([textNode('t', 'hi')]);

	async function code(promise: Promise<unknown>): Promise<string> {
		try {
			await promise;
		} catch (error) {
			expect(error).toBeInstanceOf(SvgExportError);
			return (error as SvgExportError).code;
		}
		throw new Error('expected a rejection');
	}

	it('rejects with typed codes', async () => {
		expect(await code(toSVG(textDoc, 'nope', { measurer }))).toBe('unknown_scene');
		expect(await code(toSVG(textDoc, 's1'))).toBe('measurer_required');
		expect(await code(toSVG(textDoc, 's1', { measurer, textAsPaths: true }))).toBe('outlines_required');
		const bad: ToSvgOptions[] = [
			{ localMs: Number.NaN },
			{ width: 0 },
			{ height: Number.POSITIVE_INFINITY },
			{ fontFaces: [{ family: 'X', src: 'https://evil.example/f.woff' }] },
			{ fontFaces: [{ family: 'X', src: 'data:font/woff;base64,AAAA', unicodeRange: '}; @import' }] },
			{ fontFaces: [{ family: '', src: 'data:font/woff;base64,AAAA' }] }
		];
		for (const options of bad) expect(await code(toSVG(textDoc, 's1', { measurer, ...options }))).toBe('invalid_option');
	});

	it('needs no measurer when text is only on hidden or guide layers', async () => {
		const document = doc([scene('s1', [layer('hidden', [textNode('t', 'x')], { visible: false }), layer('guide', [textNode('u', 'y')], { role: 'guide' })])]);
		await expect(toSVG(document, 's1')).resolves.toContain('<svg');
	});
});

it('embeds font faces as data: @font-face rules', async () => {
	const svg = await toSVG(single([textNode('t', 'hi', { fontFamily: 'Inter' })]), 's1', {
		measurer,
		fontFaces: [{ family: 'Inter', weight: 700, src: 'data:font/woff;base64,AAAA', format: 'woff', unicodeRange: 'U+0000-00FF' }]
	});
	const sheet = '<style>@font-face{font-family:"Inter";font-style:normal;font-weight:700;src:url("data:font/woff;base64,AAAA") format("woff");unicode-range:U+0000-00FF}</style>';
	expect(svg).toContain(sheet);
	expect(svg.indexOf('@font-face')).toBeLessThan(svg.indexOf('<text'));
	// core sanitizeSvg has no CSS at-rules in its allow-list, so it drops the embedded fonts (text
	// then falls back to the viewer's fonts); everything else survives.
	expectSafe(svg.replace(sheet, ''));
	expect(sanitizeSvgDetailed(svg).removed.elements).toBe(1);
});

describe('documentFontFaces', () => {
	const woff = new Uint8Array([0x77, 0x4f, 0x46, 0x46, 1, 2, 3, 4]);
	const woff2 = new Uint8Array([0x77, 0x4f, 0x46, 0x32, 1, 2, 3, 4]);
	const fonts = {
		fonts: [
			{ family: 'Inter', weight: 400, style: 'normal' as const, assetId: 'inter' },
			{ family: 'Inter', weight: 700, style: 'italic' as const, assetId: 'inter-bold' },
			{ family: 'Mono', weight: 400, style: 'normal' as const, assetId: 'mono' },
			{ family: 'Broken', weight: 400, style: 'normal' as const, assetId: 'broken' }
		],
		assets: {
			inter: { id: 'inter', kind: 'font' as const, src: dataUrl('font/woff', woff), mime: 'font/woff' },
			'inter-bold': { id: 'inter-bold', kind: 'font' as const, src: 'asset:inter-bold.woff2', mime: 'font/woff2' },
			mono: { id: 'mono', kind: 'font' as const, src: 'asset:mono.woff2', mime: 'font/woff2' },
			broken: { id: 'broken', kind: 'font' as const, src: dataUrl('font/woff', new Uint8Array([1, 2, 3, 4])), mime: 'font/woff' }
		}
	};

	it('embeds loadable fonts of the document (or of one scene) as data: font faces toSVG accepts', async () => {
		const document = single([textNode('t', 'hi', { fontFamily: 'Inter' }, { runs: [{ start: 0, end: 1, style: { fontFamily: 'Broken' } }] })], fonts);
		const loadAsset = vi.fn(async (asset: AssetRef) => (asset.id === 'mono' ? Promise.reject(new Error('offline')) : woff2));
		const all = await documentFontFaces(document, { loadAsset });
		expect(all).toEqual([
			{ family: 'Inter', weight: 400, style: 'normal', src: dataUrl('font/woff', woff), format: 'woff' },
			{ family: 'Inter', weight: 700, style: 'italic', src: dataUrl('font/woff2', woff2), format: 'woff2' }
		]);
		expect(await documentFontFaces(document)).toHaveLength(1);
		const used = await documentFontFaces({ ...document, fonts: document.fonts.slice(2).concat(document.fonts[0]!) }, { sceneId: 's1', loadAsset: async () => woff2 });
		expect(used.map((face) => face.family)).toEqual(['Inter']);
		const svg = await toSVG(document, 's1', { measurer, fontFaces: all });
		expect(svg.match(/@font-face/gu)).toHaveLength(2);
	});

	it('includes the label font of a scene bar chart (CF-307 review), as the renderer loads it', async () => {
		const chart = (labels: string): Node =>
			({ id: 'c', type: 'procedural', visible: true, locked: false, opacity: 1, transform: { x: 0, y: 0, scaleX: 1, scaleY: 1, rotation: 0, skewX: 0, skewY: 0, anchorX: 0, anchorY: 0 }, width: 120, height: 80, preset: 'bar-chart', seed: 1, params: { values: '1, 2', labels, font: 'Mono', growMs: 0 } }) as Node;
		const document = single([chart('A, B')], fonts);
		const faces = await documentFontFaces(document, { sceneId: 's1', loadAsset: async () => woff2 });
		expect(faces.map((face) => face.family)).toEqual(['Mono']);
		// No labels drawn: the font is not needed.
		expect(await documentFontFaces(single([chart('')], fonts), { sceneId: 's1', loadAsset: async () => woff2 })).toEqual([]);
		const svg = await toSVG(document, 's1', { fontFaces: faces });
		expect(svg).toContain('@font-face');
		expect(svg).toContain('font-family="&quot;Mono&quot;, sans-serif"');
	});
});

describe('compositing as the renderer does it (CF-207 review)', () => {
	const fixture = (id: string) => (VECTOR_FIXTURES.find((candidate) => candidate.id === id) as (typeof VECTOR_FIXTURES)[number]).doc;

	it('svg node opacity: per shape in vector mode, one group opacity for a texture', async () => {
		const svg = await toSVG(fixture('svg-opacity'), 's1');
		expectSafe(svg);
		const nested = (nodeId: string): string => {
			const start = svg.indexOf(`data-cf-node="${nodeId}"`);
			return svg.slice(svg.indexOf('<svg ', start), svg.indexOf('</svg>', start));
		};
		for (const nodeId of ['own', 'inner', 'layered']) {
			const markup = nested(nodeId);
			expect(markup, nodeId).not.toMatch(/^<svg [^>]*opacity=/u);
			expect(markup.match(/style="fill-opacity:0\.5;stroke-opacity:0\.5"/gu), nodeId).toHaveLength(2);
		}
		expect(nested('tex')).toMatch(/^<svg [^>]* opacity="0\.5">/u);
		expect(nested('tex')).not.toContain('fill-opacity');
	});

	it('pushes the mask of a group with a blend mode inside down to its leaves (intersected with their own)', async () => {
		const svg = await toSVG(fixture('group-mask-blend'), 's1');
		expectSafe(svg);
		// No mask on the groups: a masked <g> would isolate the blend from the scene behind.
		expect(svg).toMatch(/<g data-cf-node="masked" transform="matrix\(1 0 0 1 20 20\)">/u);
		expect(svg).toMatch(/<g data-cf-node="red" mask="url\(#cf-red-[0-9a-f]+-mask\)" style="mix-blend-mode:multiply">/u);
		expect(svg).toMatch(/<g data-cf-node="plain" transform="[^"]+" mask="url\(#cf-plain-[0-9a-f]+-mask\)">/u);
		expect(svg).toMatch(/<g data-cf-node="inner">/u);
		// The leaf's own mask, its content masked by its group's mask (an intersection).
		const own = /<g data-cf-node="blue" mask="url\(#(cf-blue-[0-9a-f]+-mask)\)" style="mix-blend-mode:screen">/u.exec(svg)?.[1] as string;
		expect(svg).toMatch(new RegExp(`<mask id="${own}"[^>]*><g mask="url\\(#${own}-2\\)"><g transform="[^"]+"><ellipse [^>]*fill="#ffffff"/>`, 'u'));
		expect(svg).toContain(`<mask id="${own}-2"`);
		// Without a blend mode inside, a group keeps its mask.
		const plainGroup = single([group('g', [shape('a', 'rect')], { mask: { nodeId: 'm' } }), shape('m', 'rect', { width: 10, height: 10 })]);
		expect(await toSVG(plainGroup, 's1')).toMatch(/<g data-cf-node="g" mask="url\(#cf-g-[0-9a-f]+-mask\)"><g data-cf-node="a">/u);
	});

	it('blends the output of a filtered node or group with the scene, its children drawn normally', async () => {
		const svg = await toSVG(fixture('blend-filters'), 's1');
		expectSafe(svg);
		expect(svg).toMatch(/<g data-cf-node="scrblur" [^>]*filter="url\(#[^)]+\)" style="mix-blend-mode:screen">/u);
		expect(svg).toMatch(/<g data-cf-node="ovlgroup" [^>]*filter="url\(#[^)]+\)" style="mix-blend-mode:overlay"><g data-cf-node="o1">/u);
		expect(svg).not.toMatch(/data-cf-node="o[12]"[^>]*mix-blend-mode/u);
	});

	it('blurs along the output axes for a rotated node with non-uniform scale (scene-space filter)', async () => {
		const svg = await toSVG(fixture('blur-skewed'), 's1');
		expectSafe(svg);
		// The node's <g> undoes the parent (here: nothing), the inner <g> carries its world matrix.
		expect(svg).toMatch(/<g data-cf-node="stretched" filter="url\(#[^)]+\)"><g transform="matrix\(1\.767767 1\.767767 -0\.424264 0\.424264 50 8\)"><rect /u);
		// strength 4 x 1.39 x |(a, c)| = 10.1079 along x, the same along y here; in node px it would be
		// an ellipse stretched along the node's diagonal.
		expect(svg).toMatch(/<feGaussianBlur in="SourceGraphic" stdDeviation="10\.1079"/u);
		// Inside a rotated, stretched group: the shadow's <g> undoes the group transform.
		expect(svg).toMatch(/<g data-cf-node="shadowed" transform="matrix\([^)]+\)" filter="url\(#[^)]+\)"><g transform="matrix\([^)]+\)"><rect /u);
		// A similarity keeps the filter in node px.
		const similar = await toSVG(single([shape('r', 'rect', { filters: [{ type: 'blur', strength: 4 }] }, { rotation: 30, scaleX: 2, scaleY: 2 })]), 's1');
		expect(similar).toMatch(/<g data-cf-node="r" transform="matrix\([^)]+\)" filter="url\(#[^)]+\)"><rect /u);
	});

	it('asks rasterize for the node box grown by what its blur and shadow draw outside it', async () => {
		const keyed = { type: 'chroma_key' as const, color: '#00ff00', similarity: 0.3, smoothness: 0.1, spill: 0.1 };
		const document = single(
			[
				image('shadow', 'pic', { width: 30, height: 20, filters: [keyed, { type: 'drop_shadow', color: '#000000', blur: 4, offsetX: 10, offsetY: 0, alpha: 1 }] }),
				image('blurred', 'pic', { width: 30, height: 20, filters: [keyed, { type: 'blur', strength: 2 }] }, { x: 60 })
			],
			{ assets: { pic: imageAsset('pic') } }
		);
		const boxes = new Map<string, { x: number; y: number; width: number; height: number }>();
		const { svg } = await toSVGDetailed(document, 's1', {
			rasterize: async (nodeId, request) => {
				boxes.set(nodeId, request.box);
				return dataUrl('image/png', PICTURE_PNG);
			}
		});
		// Shadow: 3 sigma (1.33 x 4 + 1) + offset 10 + 2 = 30.96; blur: 3 x 1.39 x 2 + 2 = 10.34.
		expect(boxes.get('shadow')?.x).toBeCloseTo(-30.96, 2);
		expect(boxes.get('shadow')?.width).toBeCloseTo(30 + 2 * 30.96, 2);
		expect(boxes.get('blurred')?.y).toBeCloseTo(-10.34, 2);
		expect(boxes.get('blurred')?.height).toBeCloseTo(20 + 2 * 10.34, 2);
		expect(svg).toMatch(/<image x="-30\.96" y="-30\.96" width="91\.92" height="81\.92"/u);
		expectSafe(svg);
	});
});

describe('documentFontFaces skips faces toSVG would reject', () => {
	it('leaves out a symbol-only family so the export still runs', async () => {
		const woff = new Uint8Array([0x77, 0x4f, 0x46, 0x46, 1, 2, 3, 4]);
		const document = single([textNode('t', 'hi', { fontFamily: '★' }), textNode('u', 'ok', { fontFamily: 'Inter' }, {}, { y: 40 })], {
			fonts: [
				{ family: '★', weight: 400, style: 'normal', assetId: 'star' },
				{ family: 'Inter', weight: 400, style: 'normal', assetId: 'inter' }
			],
			assets: {
				star: { id: 'star', kind: 'font', src: dataUrl('font/woff', woff), mime: 'font/woff' },
				inter: { id: 'inter', kind: 'font', src: dataUrl('font/woff', woff), mime: 'font/woff' }
			}
		});
		const faces = await documentFontFaces(document, { sceneId: 's1' });
		expect(faces.map((face) => face.family)).toEqual(['Inter']);
		const { svg } = await toSVGDetailed(document, 's1', { measurer, fontFaces: faces });
		expect(svg).toContain('font-family="sans-serif"');
	});
});

describe('textAsPaths with the OpenType measurer', () => {
	const outlineMeasurer = createOpenTypeMeasurer([...interRegular(), ...notoJp()], { fallbackFamilies: ['Noto Sans JP'] });

	it('draws tabs as blank advances and reports characters the fonts lack (emoji) instead of silent boxes', async () => {
		const tabs = await toSVGDetailed(single([textNode('t', 'A\tB\tC', { fontSize: 32 }, { width: 300 })]), 's1', { measurer: outlineMeasurer, textAsPaths: true });
		expect(tabs.warnings).toEqual([]);
		const spaces = await toSVG(single([textNode('t', 'A B C', { fontSize: 32 }, { width: 300 })]), 's1', { measurer: outlineMeasurer, textAsPaths: true });
		expect(tabs.svg).toBe(spaces);
		const emoji = await toSVGDetailed(single([textNode('t', 'Hi 😀👍🏽 ok', { fontSize: 32 }, { width: 300 })]), 's1', { measurer: outlineMeasurer, textAsPaths: true });
		expect(emoji.warnings.map((warning) => [warning.nodeId, warning.reason])).toEqual([['t', 'glyph_missing']]);
		expect(emoji.warnings[0]?.message).toContain('U+1F600, U+1F44D, U+1F3FD');
		expectSafe(emoji.svg);
	});

	it('outlines bar-chart labels too: an outline measurer is required and missing glyphs are reported (CF-307 review)', async () => {
		const chart = (labels: string): Node =>
			({ id: 'c', type: 'procedural', visible: true, locked: false, opacity: 1, transform: { x: 0, y: 0, scaleX: 1, scaleY: 1, rotation: 0, skewX: 0, skewY: 0, anchorX: 0, anchorY: 0 }, width: 120, height: 80, preset: 'bar-chart', seed: 1, params: { values: '1, 2', labels, font: 'Inter', growMs: 0 } }) as Node;
		const labelled = single([chart('a, b')]);
		await expect(toSVGDetailed(labelled, 's1', { textAsPaths: true })).rejects.toMatchObject({ code: 'outlines_required' });
		await expect(toSVGDetailed(labelled, 's1', { textAsPaths: true, measurer })).rejects.toMatchObject({ code: 'outlines_required' });
		// Without textAsPaths labels are <text> and need no measurer; without labels nothing is required.
		expect((await toSVGDetailed(labelled, 's1')).svg).toContain('<text ');
		expect((await toSVGDetailed(single([chart('')]), 's1', { textAsPaths: true })).warnings).toEqual([]);
		const outlined = await toSVGDetailed(labelled, 's1', { textAsPaths: true, measurer: outlineMeasurer });
		expect(outlined.warnings).toEqual([]);
		expect(outlined.svg).not.toContain('<text');
		expect(outlined.svg).toMatch(/<path d="M/u);
		const emoji = await toSVGDetailed(single([chart('a, 😀')]), 's1', { textAsPaths: true, measurer: outlineMeasurer });
		expect(emoji.warnings.map((warning) => [warning.nodeId, warning.reason])).toEqual([['c', 'glyph_missing']]);
		expect(emoji.warnings[0]?.message).toContain('U+1F600');
		expectSafe(emoji.svg);
	});

	it('draws synthetic italic and bold as the browser synthesises them', async () => {
		const document = (style: Partial<TextStyle>) => single([textNode('t', 'Bold 日本', { fontSize: 36, ...style }, { width: 300 })]);
		const plain = await toSVG(document({}), 's1', { measurer: outlineMeasurer, textAsPaths: true });
		const italic = await toSVG(document({ italic: true }), 's1', { measurer: outlineMeasurer, textAsPaths: true });
		expect(italic).not.toBe(plain);
		const bold = await toSVG(document({ fontWeight: 700 }), 's1', { measurer: outlineMeasurer, textAsPaths: true });
		// No 700 face at all: every glyph is filled and stroked 36 / 32 px wide in its colour.
		expect(bold).toMatch(/<path d="M[^"]+" fill="#111111" stroke="#111111" stroke-width="1\.125"\/>/u);
		expectSafe(bold);
	});
});

describe('regression fixes', () => {
	it('rasterizes PathNode, autoHeight TextNode and stroked ShapeNode with finite boxes, skipping empty 0x0 paths', async () => {
		const calls: { nodeId: string; box: { x: number; y: number; width: number; height: number } }[] = [];
		const document = single([
			path('p', 'M10 20L70 50', { stroke: { color: '#000000', width: 4 }, fill: undefined }),
			path('empty', '', { fill: '#000000' }),
			textNode('t', 'Auto height', { fontSize: 20 }, { width: 140 }),
			shape('s', 'rect', { width: 30, height: 20, stroke: { color: '#111111', width: 6 } })
		]);
		const { svg, warnings } = await toSVGDetailed(document, 's1', {
			measurer,
			rasterizeIf: () => true,
			rasterize: async (nodeId, req) => {
				calls.push({ nodeId, box: req.box });
				return dataUrl('image/png', PICTURE_PNG);
			}
		});
		expect(warnings).toEqual([]);
		expect(calls.map((c) => c.nodeId)).toEqual(['p', 't', 's']);
		for (const call of calls) {
			expect(Number.isFinite(call.box.x)).toBe(true);
			expect(Number.isFinite(call.box.y)).toBe(true);
			expect(call.box.width).toBeGreaterThan(0);
			expect(call.box.height).toBeGreaterThan(0);
		}
		// Stroked shape box includes stroke padding; path box includes path bounds + stroke.
		expect(calls[0]!.box.width).toBeGreaterThan(60);
		expect(calls[2]!.box.width).toBe(30 + 12);
		expect(svg.match(/<image /gu)).toHaveLength(3);
	});

	it('documentFontFaces cleanly skips fonts when loadAsset returns an invalid non-bytes value', async () => {
		const document = single([textNode('t', 'hi', { fontFamily: 'Bad' })], {
			fonts: [{ family: 'Bad', weight: 400, style: 'normal', assetId: 'bad' }],
			assets: { bad: { id: 'bad', kind: 'font', src: 'asset:bad.woff', mime: 'font/woff' } }
		});
		const faces = await documentFontFaces(document, { loadAsset: async () => 123 as unknown as Uint8Array });
		expect(faces).toEqual([]);
	});

	it('scopes root svg id/class references, whitespace/flag attribute selectors, and !important opacity in embedded SVGs', async () => {
		const rootStyled = [
			'<svg xmlns="http://www.w3.org/2000/svg" id="root" class="root-cls" viewBox="0 0 20 20">',
			'<style>#root{opacity:0.8} .root-cls{stroke:#111111} rect[id="r1"]{fill:#2563eb} rect[id$="-x"]{opacity:0.4}</style>',
			'<defs><linearGradient id="g"><stop offset="0" stop-color="#ff0000"/><stop offset="1" stop-color="#0000ff"/></linearGradient></defs>',
			'<rect id="r1" width="10" height="10" fill="url(#g)"/><use href="#root"/></svg>'
		].join('');
		const inlineOpacity = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><rect width="10" height="10" fill="#ff0000" style="fill-opacity:0.5"/></svg>';
		const document = single([svgNode('a', 'rootStyled', { mode: 'texture' }), svgNode('b', 'inlineOpacity', { mode: 'vector', opacity: 0.5 }, { x: 60 })], {
			assets: { rootStyled: svgAsset('rootStyled', rootStyled), inlineOpacity: svgAsset('inlineOpacity', inlineOpacity) }
		});
		const { svg, warnings } = await toSVGDetailed(document, 's1');
		expectSafe(svg);
		expect(warnings.map((w) => [w.nodeId, w.reason])).toEqual([['a', 'asset_style_dropped']]);
		const rootId = /<svg id="(cf-a-[0-9a-f]+-svg)"/u.exec(svg)?.[1] as string;
		expect(svg).toContain(`#${rootId}{opacity:0.8}`);
		expect(svg).toContain(`#${rootId}.root-cls,#${rootId} .root-cls{stroke:#111111}`);
		expect(svg).toContain(`#${rootId} rect[id="${rootId}-r1"]{fill:#2563eb}`);
		expect(svg).not.toContain('id$=');
		expect(svg).toContain(`<use href="#${rootId}"/>`);
		expect(svg).not.toContain(`${rootId}-root`);
		// Direct scopeStylesheet check for whitespace and case-insensitive flags in attribute selectors.
		const scoped = scopeStylesheet('rect[ id = "r1" i ]{fill:#2563eb}\nrect[ id $= "-x" i ]{opacity:0.4}', 'p-', 'root-1');
		expect(scoped.sheet).toBe('#root-1 rect[id="p-r1" i]{fill:#2563eb}');
		expect(scoped.dropped).toBe(1);
		// Vector opacity multiplies 0.5 * 0.5 = 0.25 without duplicating fill-opacity.
		expect(svg).toContain('style="fill-opacity:0.25;stroke-opacity:0.5"');
	});

	it('expands mask region to zoomed-out camera viewport', async () => {
		const document = doc(
			[
				scene(
					's1',
					[
						layer('l', [
							shape('m', 'rect', { width: 200, height: 200, fill: '#ffffff' }, { x: -40, y: -40 }),
							shape('target', 'rect', { width: 200, height: 200, fill: '#ff0000', mask: { nodeId: 'm' } }, { x: -40, y: -40 })
						])
					],
					{ camera: { rect: { x: -0.5, y: -0.5, w: 2, h: 2 } } as never }
				)
			],
			{ width: 160, height: 120 }
		);
		const svg = await toSVG(document, 's1', { camera: true });
		expectSafe(svg);
		// Camera zooms out 2x around center: scene [-80, 240] x [-60, 180] is visible; in target-local space (x - -40) that starts at -40, -20.
		const maskTag = /<mask [^>]*>/u.exec(svg)?.[0] ?? '';
		expect(maskTag).toContain('x="-40"');
		expect(maskTag).toContain('y="-20"');
		expect(maskTag).toContain('width="320"');
		expect(maskTag).toContain('height="240"');
	});

	it('applies per-layer layerCameraTransform when camera: true and layers have parallax', async () => {
		const document = doc(
			[
				scene(
					's1',
					[
						{ ...layer('bg', [shape('r-bg', 'rect', { width: 100, height: 100, fill: '#112233' })]), parallax: 0 },
						{ ...layer('mid', [shape('r-mid', 'rect', { width: 100, height: 100, fill: '#445566' })]), parallax: 0.5 },
						{ ...layer('fg', [shape('r-fg', 'rect', { width: 100, height: 100, fill: '#778899' })]), parallax: 1.5 }
					],
					{ camera: { rect: { x: 0.25, y: 0.25, w: 0.5, h: 0.5 } } as never }
				)
			],
			{ width: 200, height: 100 }
		);
		const svg = await toSVG(document, 's1', { camera: true, background: false });
		expectSafe(svg);
		// bg has parallax 0 -> pinned to identity (no transform attribute on its <g>)
		expect(svg).toContain('<g data-cf-layer="bg">');
		// mid has parallax 0.5 -> effW = 0.75, scale = 1 / 0.75 = 1.333333...
		expect(svg).toMatch(/<g data-cf-layer="mid" transform="matrix\(1\.333/);
		// fg has parallax 1.5 -> effW = 0.25, scale = 1 / 0.25 = 4
		expect(svg).toMatch(/<g data-cf-layer="fg" transform="matrix\(4 0 0 4 -300 -150\)"/);
	});
});
