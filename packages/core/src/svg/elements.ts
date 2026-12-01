/** SVG element allow-list shared by the sanitiser and the CSS reader (CF-206). */

/**
 * Elements kept (SVG local names, case-sensitive). Everything else is dropped
 * with its whole subtree: `<script>`, `<foreignObject>`, animation elements
 * (`<animate>`, `<set>`, `<animateTransform>`, `<animateMotion>`, which could
 * set `href` or event attributes; documents are drawn as still frames
 * anyway), `<feImage>` (loads other documents), `<iframe>`, `<metadata>`,
 * `<switch>`, `<view>`, `<cursor>`, `<font>`, editor namespaces (Inkscape,
 * Sodipodi, Illustrator) and every element outside the SVG namespace.
 * `<a>` is kept as `<g>` (its children stay, its link does not).
 */
export const SVG_ELEMENTS: ReadonlySet<string> = new Set([
	'svg',
	'g',
	'defs',
	'title',
	'desc',
	'symbol',
	'use',
	'path',
	'rect',
	'circle',
	'ellipse',
	'line',
	'polyline',
	'polygon',
	'text',
	'tspan',
	'textPath',
	'linearGradient',
	'radialGradient',
	'stop',
	'clipPath',
	'mask',
	'pattern',
	'image',
	'marker',
	'style',
	'filter',
	'feBlend',
	'feColorMatrix',
	'feComponentTransfer',
	'feComposite',
	'feConvolveMatrix',
	'feDiffuseLighting',
	'feDisplacementMap',
	'feDistantLight',
	'feDropShadow',
	'feFlood',
	'feFuncA',
	'feFuncB',
	'feFuncG',
	'feFuncR',
	'feGaussianBlur',
	'feMerge',
	'feMergeNode',
	'feMorphology',
	'feOffset',
	'fePointLight',
	'feSpecularLighting',
	'feSpotLight',
	'feTile',
	'feTurbulence'
]);
