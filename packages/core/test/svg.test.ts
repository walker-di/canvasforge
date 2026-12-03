import { describe, expect, it } from 'vitest';
import {
	SVG_DEFAULT_SIZE,
	SVG_LIMITS,
	SVG_VECTOR_MAX_PATH_COMMANDS,
	SvgSanitizeError,
	classifySvg,
	countPathDataCommands,
	countSvgPathCommands,
	decodeDataUrl,
	decodeUtf8,
	encodeBase64,
	explainSvgClassification,
	importSvg,
	listSvgColors,
	normalizeRecolorMap,
	normalizeSvgColor,
	normalizeSvgPaints,
	parseDocument,
	parseSvgLength,
	parseXml,
	readSvgViewport,
	recolorSvg,
	recolorTarget,
	sanitizeSvg,
	sanitizeSvgDetailed,
	serializeXml,
	sha256Hex,
	svgIntrinsicSize,
	withSvgPixelSize,
	type SvgErrorCode
} from '../src/index.js';
import { doc, scene } from './helpers.js';

const NS = 'xmlns="http://www.w3.org/2000/svg"';
const svg = (body: string, attrs = 'viewBox="0 0 10 10"') => `<svg ${NS} ${attrs}>${body}</svg>`;

function code(run: () => unknown): SvgErrorCode | undefined {
	try {
		run();
	} catch (error) {
		expect(error).toBeInstanceOf(SvgSanitizeError);
		return (error as SvgSanitizeError).code;
	}
	return undefined;
}

describe('parseXml / serializeXml', () => {
	it('reads elements, attributes, text, CDATA and character references; drops comments and PIs', () => {
		const root = parseXml(`<?xml version="1.0"?><!-- c --><a x='1' y="&lt;&#x41;&#66;&amp;"><b/>t<![CDATA[<raw>]]><?pi x?></a>`);
		expect(serializeXml(root)).toBe('<a x="1" y="&lt;AB&amp;"><b/>t&lt;raw&gt;</a>');
	});

	it.each<[string, string]>([
		['<svg><rect></svg>', 'mismatched tag'],
		['<svg>', 'unclosed root'],
		['<svg x=1/>', 'unquoted attribute'],
		['<svg x="1" x="2"/>', 'duplicate attribute'],
		['<svg x="<"/>', '< in a value'],
		['<svg>&nbsp;</svg>', 'HTML entity'],
		['<svg>a & b</svg>', 'stray ampersand'],
		['<svg/><svg/>', 'two roots'],
		['text<svg/>', 'text before the root'],
		['<svg>&#0;</svg>', 'illegal character reference'],
		['<svg><!-- open', 'unterminated comment'],
		['<svg x="1"y="2"/>', 'attributes without whitespace']
	])('rejects %s (%s)', (input) => {
		expect(code(() => parseXml(input))).toBe('malformed');
	});

	it('enforces the limits with clear codes', () => {
		expect(code(() => parseXml(svg(''), { ...SVG_LIMITS, maxBytes: 10 }))).toBe('too_large');
		expect(code(() => parseXml(`<svg>${'<g/>'.repeat(10)}</svg>`, { ...SVG_LIMITS, maxElements: 10 }))).toBe('too_many_elements');
		expect(code(() => parseXml(`${'<g>'.repeat(5)}${'</g>'.repeat(5)}`, { ...SVG_LIMITS, maxDepth: 4 }))).toBe('too_deep');
		expect(code(() => parseXml(`<svg d="${'1'.repeat(20)}"/>`, { ...SVG_LIMITS, maxAttributeLength: 10 }))).toBe('attribute_too_long');
		expect(code(() => parseXml('   '))).toBe('empty');
		// Multi-byte text counts in UTF-8 bytes.
		expect(code(() => parseXml(`<svg>${'é'.repeat(6)}</svg>`, { ...SVG_LIMITS, maxBytes: 16 }))).toBe('too_large');
	});
});

describe('sanitizeSvg: abuse corpus (RF-05)', () => {
	const XLINK = 'xmlns:xlink="http://www.w3.org/1999/xlink"';
	/** Payloads that must come out without any active content. */
	const corpus: [string, string][] = [
		['onload on the root', `<svg ${NS} onload="alert(1)" viewBox="0 0 1 1"/>`],
		['mixed-case handlers', svg('<rect OnClick="a()" ONMOUSEOVER="b()" onFocusIn="c()" width="1" height="1"/>')],
		['namespaced handler', `<svg ${NS} xmlns:ev="http://www.w3.org/2001/xml-events" viewBox="0 0 1 1"><rect ev:onclick="alert(1)" ev:event="click"/></svg>`],
		['script', svg('<script>alert(1)</script>')],
		['upper-case SCRIPT', svg('<SCRIPT>alert(1)</SCRIPT>')],
		['script with xlink src', svg(`<script ${XLINK} xlink:href="https://evil.example/x.js"/>`)],
		['prefixed script', `<svg:svg xmlns:svg="http://www.w3.org/2000/svg" viewBox="0 0 1 1"><svg:script>alert(1)</svg:script></svg:svg>`],
		['xhtml script by prefix', `<svg ${NS} xmlns:h="http://www.w3.org/1999/xhtml" viewBox="0 0 1 1"><h:script>alert(1)</h:script></svg>`],
		['xhtml by default namespace', svg('<g xmlns="http://www.w3.org/1999/xhtml"><img src="x" onerror="alert(1)"/></g>')],
		['foreignObject', svg('<foreignObject><body xmlns="http://www.w3.org/1999/xhtml"><img src="x" onerror="alert(1)"/></body></foreignObject>')],
		['a href javascript', svg('<a href="javascript:alert(1)"><rect width="1" height="1"/></a>')],
		['a xlink:href mixed case', svg(`<a ${XLINK} xlink:href="JaVaScRiPt:alert(1)"><rect width="1" height="1"/></a>`)],
		['entity-encoded javascript', svg('<a href="&#106;avascript:alert(1)"><circle r="1"/></a>')],
		['tab inside javascript', svg('<a href="java&#x09;script:alert(1)"><circle r="1"/></a>')],
		['xlink bound to another prefix', `<svg ${NS} xmlns:l="http://www.w3.org/1999/xlink" viewBox="0 0 1 1"><use l:href="https://evil.example/s.svg#a"/></svg>`],
		['use of an external document', svg('<use href="https://evil.example/sprite.svg#icon"/>')],
		['use of a data document', svg('<use href="data:image/svg+xml;base64,PHN2Zz48c2NyaXB0PmFsZXJ0KDEpPC9zY3JpcHQ+PC9zdmc+#x"/>')],
		['image from the network', svg('<image href="https://evil.example/track.png" width="1" height="1"/>')],
		['image svg data uri', svg(`<image ${XLINK} xlink:href="data:image/svg+xml;base64,PHN2Zy8+" width="1" height="1"/>`)],
		['image html data uri', svg('<image href="data:text/html,&lt;script&gt;alert(1)&lt;/script&gt;" width="1" height="1"/>')],
		['feImage', svg('<filter id="f"><feImage href="https://evil.example/x.png"/></filter>')],
		['animate href', svg('<a><animate attributeName="href" to="javascript:alert(1)"/><circle r="1"/></a>')],
		['set onmouseover', svg('<rect width="1" height="1"><set attributeName="onmouseover" to="alert(1)"/></rect>')],
		['animate with onbegin', svg('<animate onbegin="alert(1)" attributeName="x" dur="1s"/>')],
		['animateTransform and animateMotion', svg('<animateTransform attributeName="transform"/><animateMotion path="M0 0"/>')],
		['iframe, embed, object, handler', svg('<iframe src="https://evil.example"/><embed src="x"/><object data="x"/><handler>alert(1)</handler>')],
		['style @import and external url', svg('<style>@import url(https://evil.example/x.css); rect { fill: url(https://evil.example/p) }</style>')],
		['style @import in CDATA', svg("<style><![CDATA[ @import 'https://evil.example/x.css'; ]]></style><rect/>")],
		['style @font-face', svg('<style>@font-face { font-family: x; src: url(https://evil.example/f.woff) } text { font-family: x }</style>')],
		['style escapes and expression', svg('<style>rect { fill: \\75 rl(https://evil.example); width: expression(alert(1)) }</style>')],
		['style binding', svg('<style>rect { -moz-binding: url(https://evil.example/x.xml#b); behavior: url(x.htc) }</style>')],
		['style attribute url', svg(`<rect style="fill:url('https://evil.example/p');stroke:red" width="1" height="1"/>`)],
		['style attribute behavior', svg('<rect style="behavior:url(x.htc);background-image:url(https://evil.example)" width="1" height="1"/>')],
		['presentation attribute external url', svg('<rect filter="url(https://evil.example/f.svg#f)" fill="url(https://evil.example#g)" width="1" height="1"/>')],
		['nested svg with onload', svg('<svg onload="alert(1)" viewBox="0 0 1 1"><rect width="1" height="1"/></svg>')],
		['processing instruction stylesheet', `<?xml-stylesheet href="https://evil.example/x.css"?>${svg('<rect/>')}`],
		['DOCTYPE with external DTD', `<!DOCTYPE svg PUBLIC "-//W3C//DTD SVG 1.1//EN" "https://evil.example/svg11.dtd">${svg('<rect/>')}`],
		['DOCTYPE internal subset without references', `<!DOCTYPE svg [<!ENTITY x SYSTEM "file:///etc/passwd">]>${svg('<rect/>')}`],
		['title holding script', svg('<title>hi<script>alert(1)</script></title>')],
		['text with markup-looking content', svg('<text>&lt;script&gt;alert(1)&lt;/script&gt;</text>')],
		// CSS image functions load a URL without `url()`.
		['style attribute image-set', svg('<rect style="mask:image-set(&quot;https://evil.example/a.png&quot; 1x)" width="1" height="1"/>')],
		['style attribute image()', svg('<rect style="mask:image(&quot;https://evil.example/a.png&quot;)" width="1" height="1"/>')],
		['style attribute -webkit-image-set', svg('<rect style="mask:-webkit-image-set(&quot;https://evil.example/a.png&quot; 1x)" width="1" height="1"/>')],
		['style sheet image-set', svg('<style>rect{mask:image-set("https://evil.example/a.png" 1x)}</style><rect/>')],
		['style sheet cross-fade', svg('<style>rect{mask:cross-fade("https://evil.example/a.png", "https://evil.example/b.png")}</style><rect/>')],
		['mask attribute image-set', svg(`<rect mask="image-set('https://evil.example/a.png' 1x)" width="1" height="1"/>`)],
		['mask attribute with a CSS escape spelling url', svg('<rect mask="u\\72l(https://evil.example/m.svg#m)" width="1" height="1"/>')],
		['metadata and editor namespaces', `<svg ${NS} xmlns:inkscape="http://www.inkscape.org/namespaces/inkscape" viewBox="0 0 1 1"><metadata><x/></metadata><inkscape:perspective/><rect inkscape:label="evil.example"/></svg>`]
	];
	const forbidden = /script|javascript|vbscript|onload|onclick|onerror|onmouse|onbegin|onfocus|evil\.example|@import|foreignObject|animate|<set|expression|behavior|binding|iframe|embed|object|handler|feImage|passwd|xml-stylesheet|xhtml/iu;

	it.each(corpus)('neutralises: %s', (_name, input) => {
		const out = sanitizeSvg(input);
		const stripped = out.replace(/<text>[^<]*<\/text>/gu, '');
		expect(stripped).not.toMatch(forbidden);
		// Well-formed, single root <svg> in the SVG namespace, with a viewBox; and stable.
		const root = parseXml(out);
		expect(root.name).toBe('svg');
		expect(out.startsWith(`<svg ${NS}`)).toBe(true);
		expect(out).toMatch(/viewBox="[^"]+"/u);
		expect(sanitizeSvg(out)).toBe(out);
	});

	it('keeps text that only looks like markup as escaped text', () => {
		expect(sanitizeSvg(svg('<text>&lt;script&gt;</text>'))).toContain('<text>&lt;script&gt;</text>');
	});

	it('rejects entity expansion (billion laughs, XXE) instead of expanding it', () => {
		const laughs = `<!DOCTYPE lolz [<!ENTITY lol "lol"><!ENTITY lol2 "&lol;&lol;&lol;&lol;&lol;&lol;&lol;&lol;">]>${svg('<text>&lol2;</text>')}`;
		expect(code(() => sanitizeSvg(laughs))).toBe('malformed');
		const xxe = `<!DOCTYPE svg [<!ENTITY xxe SYSTEM "file:///etc/passwd">]>${svg('<text>&xxe;</text>')}`;
		expect(code(() => sanitizeSvg(xxe))).toBe('malformed');
	});

	it.each<[string, string, SvgErrorCode]>([
		['empty', '', 'empty'],
		['whitespace', ' \n ', 'empty'],
		['html root', '<html xmlns="http://www.w3.org/1999/xhtml"><body/></html>', 'not_svg'],
		['svg in another namespace', '<svg xmlns="https://evil.example/ns"/>', 'not_svg'],
		['prefixed svg in another namespace', '<x:svg xmlns:x="https://evil.example/ns"/>', 'not_svg'],
		['unquoted handler (HTML syntax)', '<svg onload=alert(1)>', 'malformed'],
		['truncated', '<svg viewBox="0 0 1 1"><rect', 'malformed']
	])('rejects %s', (_name, input, expected) => {
		expect(code(() => sanitizeSvg(input))).toBe(expected);
	});

	it('applies custom limits', () => {
		expect(code(() => sanitizeSvg(svg('<g/>'.repeat(5)), { maxElements: 3 }))).toBe('too_many_elements');
		expect(code(() => sanitizeSvg(svg('<path d="M0 0"/>'), { maxBytes: 20 }))).toBe('too_large');
	});

	it('keeps only <style> rules whose selectors cannot reach a host page', () => {
		const out = sanitizeSvg(
			svg(
				'<style>*{display:none} body{visibility:hidden} html,:root{opacity:0} :not(path){display:none} svg{display:none} a{fill:red} p .x{fill:red} .x:hover{fill:red} ::selection{fill:red} > .x{fill:red}' +
					' .st0{fill:#f00} #icon{stroke:#000} path.a{fill:#0f0} g > .b + .c ~ rect{fill:#00f} [fill="x"].d{stroke:#111} linearGradient stop{stop-color:#fff}</style>'
			)
		);
		expect(out).toContain('<style>.st0{fill:#f00}\n#icon{stroke:#000}\npath.a{fill:#0f0}\ng &gt; .b + .c ~ rect{fill:#00f}\n[fill="x"].d{stroke:#111}\nlinearGradient stop{stop-color:#fff}</style>');
		expect(out).not.toMatch(/display|visibility|opacity|hover|selection|body|html|root|not\(/u);
	});

	it('keeps only text in <title> and <desc> (HTML integration points)', () => {
		expect(sanitizeSvg(svg('<desc>a<style>*{display:none} .x{fill:red}</style>b</desc><title>t<g/></title>'))).toBe(svg('<desc>ab</desc><title>t</title>'));
	});

	it('reads at-rule-heavy style sheets in linear time', () => {
		// Each at-rule used to rescan the rest of the sheet for ";" (or "{"): quadratic, seconds here.
		for (const rule of ['@a{}', '@a;']) {
			const started = performance.now();
			const out = sanitizeSvg(svg(`<style>${rule.repeat(250_000)}.x{fill:red}</style>`));
			expect(performance.now() - started).toBeLessThan(1500);
			expect(out).toContain('<style>.x{fill:red}</style>');
		}
	});

	describe('reference expansion', () => {
		/** `levels` groups, each drawing `fan` copies of the previous one, then one drawing of the last. */
		const useBomb = (levels: number, fan: number) => {
			let defs = '<path id="l0" d="M0 0L10 10L0 10Z"/>';
			for (let level = 1; level <= levels; level++) defs += `<g id="l${level}">${`<use href="#l${level - 1}"/>`.repeat(fan)}</g>`;
			return svg(`<defs>${defs}</defs><use href="#l${levels}"/>`);
		};

		it('rejects nested <use> that expands to billions of elements (a few KB of source)', () => {
			const bomb = useBomb(9, 10);
			expect(bomb.length).toBeLessThan(2500);
			const started = performance.now();
			expect(code(() => sanitizeSvg(bomb))).toBe('too_many_elements');
			expect(performance.now() - started).toBeLessThan(1000);
			// The same structure at a size browsers draw quickly is kept.
			expect(sanitizeSvg(useBomb(3, 10))).toContain('<use href="#l3"/>');
		});

		it('counts pattern, marker and style-sheet references too', () => {
			let patterns = '<pattern id="p0" width="1" height="1"><rect width="1" height="1" fill="#f00"/></pattern>';
			for (let level = 1; level <= 8; level++) {
				patterns += `<pattern id="p${level}" width="1" height="1">${`<rect width="1" height="1" fill="url(#p${level - 1})"/>`.repeat(10)}</pattern>`;
			}
			expect(code(() => sanitizeSvg(svg(`<defs>${patterns}</defs><rect width="9" height="9" fill="url(#p8)"/>`)))).toBe('too_many_elements');
			// marker-mid draws once per vertex: 400 markers of 10 vertices of 400 markers ...
			let markers = '<marker id="m0"><rect width="1" height="1"/></marker>';
			for (let level = 1; level <= 4; level++) markers += `<marker id="m${level}"><path d="M0 0${' L1 1'.repeat(100)}" style="marker-mid:url(#m${level - 1})"/></marker>`;
			expect(code(() => sanitizeSvg(svg(`<defs>${markers}</defs><path d="M0 0${' L1 1'.repeat(100)}" marker-mid="url(#m4)"/>`)))).toBe('too_many_elements');
			// A <style> rule's reference applies to every element its subject names.
			let sheet = '';
			let defs = '<rect id="s0" width="1" height="1"/>';
			for (let level = 1; level <= 8; level++) {
				sheet += `.c${level}{fill:url(#s${level - 1})}`;
				defs += `<pattern id="s${level}">${`<rect class="c${level}" width="1" height="1"/>`.repeat(10)}</pattern>`;
			}
			expect(code(() => sanitizeSvg(svg(`<style>${sheet}</style><defs>${defs}</defs><rect class="c8" width="1" height="1"/>`)))).toBe('too_many_elements');
		});

		it('ignores cycles, rejects reference chains deeper than the limit, and honours a custom limit', () => {
			expect(sanitizeSvg(svg('<g id="a"><use href="#a"/><use href="#b"/></g><g id="b"><use href="#a"/></g>'))).toContain('<use href="#a"/>');
			// Each <use> points at the next one, so expanding the first walks the whole chain.
			let chain = '';
			for (let index = 0; index < 2000; index++) chain += `<use id="u${index}" href="#u${index + 1}"/>`;
			chain += '<rect id="u2000" width="1" height="1"/>';
			expect(code(() => sanitizeSvg(svg(chain)))).toBe('too_deep');
			expect(code(() => sanitizeSvg(useBomb(2, 10), { maxExpandedElements: 50 }))).toBe('too_many_elements');
			expect(() => sanitizeSvg(useBomb(2, 10), { maxExpandedElements: 500 })).not.toThrow();
		});

		it('does not let a cycle taint memoized subtree sizes (billion-laughs bypass via back-edge)', () => {
			let defs = '<g id="seed"><rect width="1" height="1"/><g id="back"><use href="#seed"/></g></g>';
			defs += `<g id="l1">${'<use href="#back"/>'.repeat(10)}</g>`;
			for (let level = 2; level <= 8; level++) defs += `<g id="l${level}">${`<use href="#l${level - 1}"/>`.repeat(10)}</g>`;
			expect(code(() => sanitizeSvg(svg(`<defs>${defs}</defs><use href="#l8"/>`)))).toBe('too_many_elements');
		});

		it('rejects prototype entity names, prototype paint/unit/stroke lookups, and invalid CSS combinators', () => {
			expect(code(() => sanitizeSvg(svg('<text>&toString;</text>')))).toBe('malformed');
			expect(code(() => sanitizeSvg(svg('<text>&constructor;</text>')))).toBe('malformed');
			expect(normalizeSvgColor('constructor')).toBeNull();
			expect(normalizeSvgColor('toString')).toBeNull();
			expect(parseSvgLength('10constructor')).toBeNull();
			expect(explainSvgClassification(svg('<rect stroke-dasharray="1" width="1" height="1"/>'))).not.toEqual([]);
			const xmlWithProto = parseXml(svg('<rect constructor="foo" width="1" height="1"/>'));
			expect(xmlWithProto.name).toBe('svg');
			const dupXmlSpace = sanitizeSvgDetailed('<svg xmlns="http://www.w3.org/2000/svg" xmlns:x="http://www.w3.org/XML/1998/namespace" xml:space="preserve" x:space="default"/>');
			expect(dupXmlSpace.xml).toContain('xml:space="preserve"');
			expect(dupXmlSpace.xml.match(/xml:space=/gu)).toHaveLength(1);
			expect(dupXmlSpace.removed.attributes).toBe(1);
			const styleChildren = sanitizeSvgDetailed(svg('<style><script/><foreignObject/>rect{fill:red}</style>'));
			expect(styleChildren.removed.elements).toBe(2);
			const badComb = sanitizeSvgDetailed(svg('<style>rect > + path{fill:red}</style>'));
			expect(badComb.xml).not.toContain('<style>');
			expect(badComb.removed.styles).toBe(1);
		});
	});

	it('reports what it removed', () => {
		const result = sanitizeSvgDetailed(svg('<script/><rect onclick="x" width="1" style="fill:red;foo:bar"/>'));
		expect(result.removed).toEqual({ elements: 1, attributes: 1, styles: 1 });
		expect(result.addedViewBox).toBe(false);
		expect(sanitizeSvgDetailed(svg('<rect/>')).removed).toEqual({ elements: 0, attributes: 0, styles: 0 });
	});
});

describe('sanitizeSvg: benign corpus', () => {
	it.each<[string, string, string]>([
		[
			'flat icon',
			svg('<path d="M1 1h8v8H1z" fill="#3446c7"/><circle cx="5" cy="5" r="2" fill="#fff" stroke="#000" stroke-width="0.5"/>'),
			svg('<path d="M1 1h8v8H1z" fill="#3446c7"/><circle cx="5" cy="5" r="2" fill="#fff" stroke="#000" stroke-width="0.5"/>')
		],
		[
			'gradient in defs and groups',
			svg(
				'<defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#ff7a59"/><stop offset="1" stop-color="#ffd166" stop-opacity=".8"/></linearGradient></defs><g opacity=".9"><rect width="10" height="10" rx="2" fill="url(#g)"/></g>'
			),
			svg(
				'<defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#ff7a59"/><stop offset="1" stop-color="#ffd166" stop-opacity=".8"/></linearGradient></defs><g opacity=".9"><rect width="10" height="10" rx="2" fill="url(#g)"/></g>'
			)
		],
		[
			'defs/use with xlink (written as href)',
			`<svg ${NS} xmlns:xlink="http://www.w3.org/1999/xlink" viewBox="0 0 10 10"><defs><path id="p" d="M0 0L5 5"/></defs><use xlink:href="#p" x="2" stroke="#000"/></svg>`,
			svg('<defs><path id="p" d="M0 0L5 5"/></defs><use x="2" stroke="#000" href="#p"/>')
		],
		[
			'prefixed SVG, whitespace, comments, style sheet and text',
			`<?xml version="1.0" encoding="UTF-8"?>\n<!-- icon -->\n<s:svg xmlns:s="http://www.w3.org/2000/svg" width="20" height="10">\n  <s:style>\n .a { fill : #F00 ; }\n</s:style>\n  <s:text x="1" y="8" xml:space="preserve"> Hi &amp; bye </s:text>\n</s:svg>`,
			`<svg ${NS} width="20" height="10" viewBox="0 0 20 10"><style>.a{fill:#F00}</style><text x="1" y="8" xml:space="preserve"> Hi &amp; bye </text></svg>`
		]
	])('%s', (_name, input, expected) => {
		expect(sanitizeSvg(input)).toBe(expected);
	});
});

describe('classifySvg', () => {
	const vector: [string, string][] = [
		['shapes and paths', '<rect width="10" height="10" fill="#f00"/><path d="M0 0L10 10Z" fill="none" stroke="red" stroke-width="2"/>'],
		['gradient in defs', '<defs><radialGradient id="g"><stop offset="0" stop-color="#fff"/><stop offset="1" stop-color="#000"/></radialGradient></defs><circle r="5" fill="url(#g)"/>'],
		['default stroke caps written out', '<path d="M0 0L1 1" fill="none" stroke="#000" stroke-linecap="butt" stroke-linejoin="miter"/>'],
		['group paint inherited', '<g fill="#123456" stroke="#000"><rect width="1" height="1"/><path d="M0 0L1 1Z"/></g>'],
		['shape opacity on its own fill', '<rect width="1" height="1" fill="#123456" opacity="0.5"/>'],
		['fill-opacity on a filled group, child refills', '<g fill="#f00" fill-opacity=".5"><rect width="1" height="1" fill="#00f"/></g>'],
		['stroke-only line', '<line x2="1" y2="1" stroke="#000"/>'],
		['plain-number geometry', '<rect width="10" height="10" x="1e0" stroke-width="2" fill="#000"/>'],
		['gradient with spreadMethod pad', '<defs><linearGradient id="g" spreadMethod="pad"><stop offset="0" stop-color="#fff"/></linearGradient></defs><rect width="1" height="1" fill="url(#g)"/>']
	];
	const texture: [string, string, string][] = [
		['transform', '<g transform="scale(2)"><rect width="1" height="1"/></g>', 'transform'],
		['style element', '<style>rect{fill:red}</style>', '<style>'],
		['text', '<text>hi</text>', '<text>'],
		['clipPath', '<clipPath id="c"/>', '<clipPath>'],
		['mask', '<mask id="m"/>', '<mask>'],
		['filter', '<filter id="f"/>', '<filter>'],
		['pattern', '<pattern id="p"/>', '<pattern>'],
		['image', '<image href="data:image/png;base64,AA=="/>', '<image>'],
		['gradientTransform', '<defs><linearGradient id="g" gradientTransform="rotate(9)"/></defs>', 'gradientTransform'],
		['stroke-dasharray', '<path d="M0 0 L1 1" stroke-dasharray="2"/>', 'stroke-dasharray'],
		['use', '<defs><rect id="r"/></defs><use href="#r"/>', '<use>'],
		['symbol', '<symbol id="s"/>', '<symbol>'],
		['marker', '<marker id="m"/>', '<marker>'],
		['nested svg', '<svg viewBox="0 0 1 1"/>', 'nested <svg>'],
		['transform in a style attribute', '<rect style="transform:rotate(9deg)"/>', 'transform'],
		['dash in a style attribute', '<rect style="stroke-dasharray:2 1"/>', 'stroke-dasharray'],
		['translucent fill (Pixi drops alpha)', '<rect width="1" height="1" fill="#ff000080"/>', 'translucent colour'],
		['translucent rgba stroke', '<path d="M0 0L1 1" stroke="rgba(0,0,0,.5)"/>', 'translucent colour'],
		['stop-opacity', '<defs><linearGradient id="g"><stop stop-color="#fff" stop-opacity=".5"/></linearGradient></defs>', 'stop-opacity'],
		['stop-color in style', '<defs><linearGradient id="g"><stop style="stop-color:#fff"/></linearGradient></defs>', 'stop-color in style'],
		['gradient outside defs', '<linearGradient id="g"/>', 'gradient outside <defs>'],
		['gradient href', '<defs><linearGradient id="a"/><linearGradient id="b" href="#a"/></defs>', 'gradient href'],
		['currentColor', '<rect fill="currentColor"/>', 'fill: currentColor'],
		['url fallback colour', '<rect fill="url(#g) red"/>', 'fill: url(#g) red'],
		['round caps', '<path d="M0 0" stroke-linecap="round"/>', 'stroke-linecap: round'],
		['round joins in style', '<path d="M0 0" style="stroke-linejoin:round"/>', 'stroke-linejoin: round'],
		['display none', '<rect display="none"/>', 'display'],
		['percent geometry', '<rect width="50%" height="10"/>', 'width with units'],
		// Pixi reads these with Number(): "2px" and "50%" are NaN (the shape vanishes or is opaque).
		['px geometry', '<rect width="2px" height="2" fill="#f00"/>', 'width with units'],
		['px stroke-width attribute', '<path d="M0 0L1 1" fill="none" stroke="#000" stroke-width="2px"/>', 'stroke-width with units'],
		['px stroke-width in style', '<path d="M0 0L1 1" fill="none" stroke="#000" style="stroke-width:2px"/>', 'stroke-width with units'],
		['percent fill-opacity in style', '<rect width="1" height="1" fill="#f00" style="fill-opacity:50%"/>', 'fill-opacity with units'],
		['percent opacity', '<rect width="1" height="1" fill="#f00" opacity="50%"/>', 'opacity with units'],
		// Paint inheritance Pixi gets wrong.
		['fill none under a filled group', '<g fill="#f00"><rect width="2" height="2" fill="none" stroke="#00f" stroke-width="0.1"/></g>', 'fill: none under a painted parent'],
		['unpainted shape under fill none', '<g fill="none"><rect width="2" height="2"/></g>', 'fill: none under a painted parent'],
		['stroke none under a stroked group', '<g stroke="#f00" fill="#000"><rect width="2" height="2" stroke="none"/></g>', 'stroke: none under a painted parent'],
		['stroke-only group', '<g stroke="#f00"><rect width="2" height="2"/></g>', 'stroke without fill (SVG fills black)'],
		['stroked path without fill', '<path d="M0 0L1 1" stroke="#000"/>', 'stroke without fill (SVG fills black)'],
		['group opacity', '<g opacity="0.5"><rect width="1" height="1" fill="#f00"/></g>', 'group opacity'],
		['group opacity with fill', '<g opacity="0.5" fill="#123456"><rect width="1" height="1"/></g>', 'group opacity'],
		['opacity with fill-opacity', '<rect width="2" height="2" fill="#fff" fill-opacity="0.5" opacity="0.5"/>', 'opacity with inherited paint or paint opacity'],
		['opacity on an inherited fill', '<g fill="#f00"><rect width="1" height="1" opacity=".5"/></g>', 'opacity with inherited paint or paint opacity'],
		['opacity on a filled and stroked shape', '<rect width="1" height="1" fill="#f00" stroke="#00f" opacity=".5"/>', 'opacity on a filled and stroked shape'],
		['group fill-opacity without fill', '<g fill-opacity=".5"><rect width="1" height="1" fill="#fff"/></g>', 'inherited fill-opacity'],
		['child fill-opacity without fill', '<g fill="#f00" fill-opacity=".5"><rect width="1" height="1" fill-opacity="1"/></g>', 'inherited fill-opacity'],
		['group stroke-opacity without stroke', '<g stroke-opacity=".5"><path d="M0 0L1 1" fill="none" stroke="#000"/></g>', 'inherited stroke-opacity'],
		['spreadMethod reflect', '<defs><linearGradient id="g" spreadMethod="reflect"><stop offset="0" stop-color="#fff"/></linearGradient></defs>', 'gradient spreadMethod'],
		['important in style', '<rect width="1" height="1" style="fill:#f00 !important"/>', '!important'],
		['None spelled in capitals', '<rect width="1" height="1" fill="None" stroke="#000"/>', 'fill: None'],
		['clip-path attribute', '<rect clip-path="url(#c)"/>', 'clip-path']
	];

	it.each(vector)('vector: %s', (_name, body) => {
		expect(explainSvgClassification(sanitizeSvg(svg(body)))).toEqual({ mode: 'vector', reasons: [] });
	});

	it.each(texture)('texture: %s', (_name, body, reason) => {
		const result = explainSvgClassification(sanitizeSvg(svg(body)));
		expect(result.mode).toBe('texture');
		expect(result.reasons).toContain(reason);
		expect(classifySvg(sanitizeSvg(svg(body)))).toBe('texture');
	});

	it('is texture for markup that does not parse', () => {
		expect(classifySvg('<svg><rect></svg>')).toBe('texture');
	});

	it.each<[string, number]>([
		['M0 0 L1 1 Z', 3],
		['m1 1h2v2z', 4],
		['M0 0 1 1 2 2', 3],
		['M0 0L1 1 2 2 3 3', 4],
		['M0,0C1,1,2,2,3,3,4,4,5,5,6,6', 3],
		['M0 0c1 1 2 2 3 3 4 4', 3],
		['M0-1-2-3', 2],
		['M.5.5.5.5', 2],
		['M0 0a1 1 0 012 2', 2],
		['M0 0a1 1 0 0 1 2 2 1 1 0 113 3', 3],
		['M0 0a1,1,0,1,1,2,2', 2],
		['M0 0H1 2 3V4 5', 6],
		['M0 0Q1 1 2 2T3 3 4 4', 4],
		['Z', 1],
		['M0 0 L1', 2],
		['', 0],
		['1 2 3 M0 0', 1]
	])('counts path commands in "%s" as %i', (data, expected) => {
		expect(countPathDataCommands(data)).toBe(expected);
	});

	it('counts paths and points across the document, and switches to texture above the limit', () => {
		expect(countSvgPathCommands(svg('<path d="M0 0 L1 1 Z"/><path d=\'m1 1h2v2z\'/><polygon points="0,0 1,1 2,0"/>'))).toBe(10);
		const atLimit = `M0 0${' 1 1'.repeat(SVG_VECTOR_MAX_PATH_COMMANDS - 1)}`;
		expect(classifySvg(svg(`<path d="${atLimit}"/>`))).toBe('vector');
		// One more implicit command (a repeated pair, no letter) crosses it.
		expect(classifySvg(svg(`<path d="${atLimit} 2 2"/>`))).toBe('texture');
		expect(explainSvgClassification(svg(`<path d="${atLimit} 2 2"/>`)).reasons).toEqual([`more than 2000 path commands (2001)`]);
	});
});

describe('viewport and units', () => {
	it.each<[string | undefined, number | null]>([
		['12', 12],
		['12px', 12],
		[' 12.5 ', 12.5],
		['1e2', 100],
		['9pt', 12],
		['1pc', 16],
		['1in', 96],
		['2.54cm', 96],
		['25.4mm', 96],
		['2em', 32],
		['1rem', 16],
		['2ex', 16],
		['50%', null],
		['auto', null],
		['10vw', null],
		['0', null],
		['-5', null],
		['', null],
		[undefined, null]
	])('parseSvgLength(%j) = %j', (value, expected) => {
		const result = parseSvgLength(value);
		if (expected === null) expect(result).toBeNull();
		else expect(result).toBeCloseTo(expected, 9);
	});

	it.each<[string, { width: number; height: number; source: string }]>([
		['width="40" height="20" viewBox="0 0 4 4"', { width: 40, height: 20, source: 'size' }],
		['width="30pt" height="15pt"', { width: 40, height: 20, source: 'size' }],
		['width="40" viewBox="0 0 4 2"', { width: 40, height: 20, source: 'size' }],
		['height="10" viewBox="0 0 4 2"', { width: 20, height: 10, source: 'size' }],
		['viewBox="0 0 64 32"', { width: 64, height: 32, source: 'viewBox' }],
		['width="100%" height="100%" viewBox="0,0,24,12"', { width: 24, height: 12, source: 'viewBox' }],
		['width="40"', { width: 40, height: SVG_DEFAULT_SIZE.height, source: 'size' }],
		['', { width: 300, height: 150, source: 'default' }],
		['width="50%" viewBox="0 0 0 5"', { width: 300, height: 150, source: 'default' }]
	])('intrinsic size of <svg %s>', (attrs, expected) => {
		expect(svgIntrinsicSize(`<svg ${NS} ${attrs}/>`)).toEqual(expected);
	});

	it('reads the viewport from viewBox, then absolute width/height', () => {
		expect(readSvgViewport(`<svg ${NS} viewBox="-5,2 20 40" preserveAspectRatio="xMinYMax slice"/>`)).toEqual({
			x: -5,
			y: 2,
			width: 20,
			height: 40,
			align: 'xMinYMax',
			meetOrSlice: 'slice'
		});
		expect(readSvgViewport(`<svg ${NS} width="3in" height="1in"/>`)).toMatchObject({ x: 0, y: 0, width: 288, height: 96 });
		expect(readSvgViewport(`<svg ${NS} width="50%" height="10"/>`)).toBeUndefined();
	});

	it('the sanitiser always writes a viewBox, from the intrinsic size', () => {
		expect(sanitizeSvg(`<svg ${NS} width="10mm" height="5mm"/>`)).toBe(`<svg ${NS} width="10mm" height="5mm" viewBox="0 0 37.795276 18.897638"/>`);
		expect(sanitizeSvg(`<svg ${NS}/>`)).toBe(`<svg ${NS} viewBox="0 0 300 150"/>`);
		expect(sanitizeSvg(`<svg ${NS} viewBox="0 0 -1 5" width="8" height="4"/>`)).toBe(`<svg ${NS} width="8" height="4" viewBox="0 0 8 4"/>`);
		expect(sanitizeSvgDetailed(`<svg ${NS}/>`).addedViewBox).toBe(true);
	});

	it('withSvgPixelSize sets the pixel size and keeps the viewBox', () => {
		expect(withSvgPixelSize(`<svg ${NS} width="10" height="5"/>`, 40, 20)).toBe(`<svg ${NS} width="40" height="20" viewBox="0 0 10 5"/>`);
		expect(withSvgPixelSize(svg(''), 3, 4)).toBe(`<svg ${NS} viewBox="0 0 10 10" width="3" height="4"/>`);
	});
});

describe('colours', () => {
	it.each<[string, string | null]>([
		['#F00', '#ff0000'],
		['#f008', '#ff000088'],
		['#AbCdEf', '#abcdef'],
		['#abcdef80', '#abcdef80'],
		['#abcdefff', '#abcdef'],
		['red', '#ff0000'],
		['RebeccaPurple', '#663399'],
		['rgb(255, 0, 0)', '#ff0000'],
		['rgb(255 0 0)', '#ff0000'],
		['rgb(100%, 50%, 0%)', '#ff8000'],
		['rgba(0, 0, 255, 0.5)', '#0000ff80'],
		['rgb(0 0 255 / 50%)', '#0000ff80'],
		['rgb(300, -5, 12.6)', '#ff000d'],
		['hsl(120, 100%, 50%)', '#00ff00'],
		['hsl(0.5turn 100% 25%)', '#008080'],
		['hsla(240deg, 100%, 50%, .25)', '#0000ff40'],
		['  #fff !important', '#ffffff'],
		['none', null],
		['transparent', null],
		['currentColor', null],
		['inherit', null],
		['url(#g)', null],
		['#ff', null],
		['rgb(1,2)', null],
		['hsl(1, 2, 3)', null],
		['notacolor', null]
	])('normalizeSvgColor(%j) = %j', (value, expected) => {
		expect(normalizeSvgColor(value)).toBe(expected);
	});

	const paints = sanitizeSvg(
		svg(
			'<style>.a{fill:rgb(255 0 0)} .b{stroke:#00F;stroke-width:2}</style>' +
				'<rect fill="#F00" stroke="rgba(0,0,255,.5)"/><rect class="a" style="fill:red;stroke:none"/>' +
				'<defs><linearGradient id="g"><stop stop-color="hsl(120, 100%, 50%)"/><stop style="stop-color:#00ff00"/></linearGradient></defs>' +
				'<rect fill="url(#g) #123" color="navy"/><filter id="f"><feFlood flood-color="#fff"/></filter><path fill="currentColor" stroke="transparent"/>'
		)
	);

	it('lists every paint colour once with counts, most used first', () => {
		expect(listSvgColors(paints)).toEqual([
			{ color: '#ff0000', count: 3 },
			{ color: '#00ff00', count: 2 },
			{ color: '#0000ff', count: 1 },
			{ color: '#0000ff80', count: 1 },
			{ color: '#112233', count: 1 },
			{ color: '#000080', count: 1 },
			{ color: '#ffffff', count: 1 }
		]);
		expect(listSvgColors(svg('<rect/>'))).toEqual([]);
	});

	it('normalises recolour maps', () => {
		expect(normalizeRecolorMap({ RED: '#0F0', '#00f': 'blue', bad: '#fff', '#fff': 'nope', 'rgb(0 0 0)': '#ffffff80' })).toEqual({ '#000000': '#ffffff80', '#ff0000': '#00ff00' });
		expect(normalizeRecolorMap(undefined)).toEqual({});
		expect(recolorTarget('#ff000080', '#00ff00')).toBe('#00ff0080');
		expect(recolorTarget('#ff000080', '#00ff00cc')).toBe('#00ff00cc');
		expect(recolorTarget('#ff0000', '#00ff0040')).toBe('#00ff0040');
		expect(recolorTarget('#ff0000', '#00ff00')).toBe('#00ff00');
	});

	it('recolours attributes, style attributes, style sheets and url fallbacks in one pass, keeping alpha', () => {
		const out = recolorSvg(paints, { red: 'blue', '#0000FF': '#ff0000', '#0000ff80': '#00ff00', '#123': '#abcdef', '#00ff00': '#ffffff40' });
		expect(out).toContain('.a{fill:#0000ff}');
		expect(out).toContain('.b{stroke:#ff0000;stroke-width:2}');
		expect(out).toContain('<rect fill="#0000ff" stroke="#00ff0080"/>');
		expect(out).toContain('style="fill:#0000ff;stroke:none"');
		expect(out).toContain('<stop stop-color="#ffffff40"/><stop style="stop-color:#ffffff40"/>');
		expect(out).toContain('fill="url(#g) #abcdef" color="navy"');
		expect(out).toContain('fill="currentColor"');
		expect(listSvgColors(out).map((use) => use.color)).toEqual(['#0000ff', '#ffffff40', '#ff0000', '#00ff0080', '#abcdef', '#000080', '#ffffff']);
		// Deterministic, and an empty map is the identity.
		expect(recolorSvg(paints, { red: 'blue', '#0000FF': '#ff0000' })).toBe(recolorSvg(paints, { '#0000ff': 'red', '#f00': '#00f' }));
		expect(recolorSvg(paints, {})).toBe(paints);
		expect(recolorSvg(paints, { '#999999': '#000000' })).toBe(paints);
	});

	it('keeps !important when recolouring or normalising a paint', () => {
		const important = sanitizeSvg(svg('<style>.a{fill:red !important}</style><rect class="a" style="fill:blue;stroke:url(#g) lime ! important" width="1" height="1"/>'));
		expect(listSvgColors(important).map((use) => use.color)).toEqual(['#ff0000', '#0000ff', '#00ff00']);
		const out = recolorSvg(important, { '#ff0000': '#00ff00', '#00ff00': '#123456' });
		expect(out).toContain('.a{fill:#00ff00 !important}');
		expect(out).toContain('style="fill:blue;stroke:url(#g) #123456 ! important"');
		expect(normalizeSvgPaints(important)).toContain('.a{fill:#ff0000 !important}');
	});

	it('normalizeSvgPaints writes every paint as hex and leaves hex-only markup untouched', () => {
		const svg = `<svg ${NS} viewBox="0 0 1 1"><rect fill="red" stroke="rgb(0 0 255)" style="stop-color:hsl(120 100% 50%)"/><circle fill="url(#g) navy"/><path fill="currentColor"/></svg>`;
		const out = normalizeSvgPaints(svg);
		expect(out).toContain('<rect fill="#ff0000" stroke="#0000ff" style="stop-color:#00ff00"/>');
		expect(out).toContain('fill="url(#g) #000080"');
		expect(out).toContain('fill="currentColor"');
		expect(normalizeSvgPaints(out)).toBe(out);
		expect(listSvgColors(out)).toEqual(listSvgColors(svg));
	});
});

describe('importSvg (RF-05: vector or texture mode, original kept)', () => {
	it('sanitises, measures, classifies and builds an asset and a centred node', async () => {
		const input = `<svg ${NS} width="24" height="12" viewBox="0 0 2 1"><title> Arrow  icon </title><path d="M0 0h2v1z" fill="#f00"/></svg>`;
		const result = await importSvg(input, { center: { x: 100, y: 50 }, nodeId: 'n1' });
		expect(result.xml).toBe(sanitizeSvg(input));
		expect(result.warnings).toEqual([]);
		const bytes = new TextEncoder().encode(result.xml);
		const hash = await sha256Hex(bytes);
		expect(result.asset).toEqual({
			id: `svg-${hash.slice(0, 16)}`,
			kind: 'svg',
			src: `data:image/svg+xml;base64,${encodeBase64(bytes)}`,
			mime: 'image/svg+xml',
			bytes: bytes.length,
			sha256: hash,
			width: 24,
			height: 12
		});
		expect(result.node).toMatchObject({ id: 'n1', name: 'Arrow icon', type: 'svg', assetId: result.asset.id, mode: 'vector', width: 24, height: 12 });
		expect(result.node.transform).toMatchObject({ x: 88, y: 44, anchorX: 0, anchorY: 0 });
		const decoded = decodeDataUrl(result.asset.src)!;
		expect(decoded.mime).toBe('image/svg+xml');
		expect(decodeUtf8(decoded.bytes)).toBe(result.xml);
		// Same content, same asset id; the document stays valid.
		expect((await importSvg(new TextEncoder().encode(input))).asset.id).toBe(result.asset.id);
		const document = doc([scene('s', 1000, [result.node])], { assets: { [result.asset.id]: result.asset } });
		expect(parseDocument(structuredClone(document)).ok).toBe(true);
	});

	it('fits the node into the max box (never scaling up) and reports it', async () => {
		const big = await importSvg(`<svg ${NS} viewBox="0 0 400 100"/>`, { maxWidth: 200, maxHeight: 200 });
		expect([big.node.width, big.node.height]).toEqual([200, 50]);
		expect(big.node.transform).toMatchObject({ x: 0, y: 0 });
		expect(big.warnings.map((warning) => warning.code)).toEqual(['downscaled']);
		const tall = await importSvg(`<svg ${NS} width="30" height="90"/>`, { maxWidth: 200, maxHeight: 60, center: { x: 0, y: 0 } });
		expect([tall.node.width, tall.node.height]).toEqual([20, 60]);
		expect(tall.node.transform).toMatchObject({ x: -10, y: -30 });
		const small = await importSvg(`<svg ${NS} width="16" height="16"/>`, { maxWidth: 200, maxHeight: 200 });
		expect([small.node.width, small.node.height]).toEqual([16, 16]);
		const tiny = await importSvg(`<svg ${NS} width="0.0001" height="0.0001"/>`, { maxWidth: 200, maxHeight: 200 });
		expect([tiny.asset.width, tiny.asset.height]).toEqual([0.001, 0.001]);
		expect([tiny.node.width, tiny.node.height]).toEqual([0.001, 0.001]);
		await expect(importSvg(svg(''), { maxWidth: 0 })).rejects.toThrow(RangeError);
	});

	it('warns for a default size, a relative size and removed content', async () => {
		expect((await importSvg(`<svg ${NS}><rect/></svg>`)).warnings.map((warning) => warning.code)).toEqual(['default_size']);
		const relative = await importSvg(`<svg ${NS} width="100%" height="50%" viewBox="0 0 8 4"/>`);
		expect([relative.node.width, relative.node.height]).toEqual([8, 4]);
		expect(relative.warnings.map((warning) => warning.code)).toEqual(['relative_size']);
		const dirty = await importSvg(svg('<script/><rect onclick="x"/>'));
		expect(dirty.warnings).toEqual([{ code: 'sanitized', message: 'removed 1 element(s), 1 attribute(s) and 0 style declaration(s) or rule(s)' }]);
	});

	it('decides the mode: texture is honoured, vector falls back with a warning', async () => {
		const plain = svg('<rect width="1" height="1"/>');
		const fancy = svg('<text>hi</text>');
		expect((await importSvg(plain)).node.mode).toBe('vector');
		expect((await importSvg(plain, { mode: 'texture' })).node.mode).toBe('texture');
		expect((await importSvg(fancy)).node.mode).toBe('texture');
		const forced = await importSvg(fancy, { mode: 'vector' });
		expect(forced.node.mode).toBe('texture');
		expect(forced.warnings).toEqual([{ code: 'vector_unsupported', message: 'drawn as a texture: <text>' }]);
	});

	it('throws sanitiser errors', async () => {
		await expect(importSvg('')).rejects.toMatchObject({ code: 'empty' });
		await expect(importSvg('<svg><rect></svg>')).rejects.toMatchObject({ code: 'malformed' });
		await expect(importSvg('<png/>')).rejects.toMatchObject({ code: 'not_svg' });
		await expect(importSvg(new Uint8Array(32), { limits: { maxBytes: 16 } })).rejects.toMatchObject({ code: 'too_large' });
	});
});

describe('data URLs', () => {
	it('round-trips base64 and reads percent-encoded bodies', () => {
		for (const length of [0, 1, 2, 3, 4, 5, 255]) {
			const bytes = Uint8Array.from({ length }, (_, i) => (i * 37) & 255);
			expect(decodeDataUrl(`data:application/octet-stream;base64,${encodeBase64(bytes)}`)!.bytes).toEqual(bytes);
		}
		expect(encodeBase64(new TextEncoder().encode('svg'))).toBe('c3Zn');
		expect(decodeUtf8(decodeDataUrl('data:image/svg+xml,%3Csvg%2F%3E')!.bytes)).toBe('<svg/>');
		expect(decodeDataUrl('data:image/svg+xml;charset=utf-8;base64,c3Zn')!.mime).toBe('image/svg+xml');
		expect(decodeDataUrl('https://example.com/a.svg')).toBeNull();
		expect(decodeDataUrl('data:;base64,%%%')).toBeNull();
	});
});
