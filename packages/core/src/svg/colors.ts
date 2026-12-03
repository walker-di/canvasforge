/**
 * Paint colours of an SVG (CF-206): reading every colour a document paints
 * with, normalising them, and replacing them (recolour).
 */
import { parseCssDeclarations, parseCssStylesheet, serializeCssDeclarations, serializeCssStylesheet } from './css.js';
import { parseXml, serializeXml, SVG_LIMITS, walkElements, type XmlElement } from './xml.js';

/** CSS named colours (CSS Color 4), lower-case, as `#rrggbb`. `transparent` and `currentcolor` are not colours here. */
const NAMED_COLORS: Readonly<Record<string, string>> = Object.freeze(
	Object.fromEntries(
		(
			'aliceblue f0f8ff antiquewhite faebd7 aqua 00ffff aquamarine 7fffd4 azure f0ffff beige f5f5dc bisque ffe4c4 black 000000 ' +
			'blanchedalmond ffebcd blue 0000ff blueviolet 8a2be2 brown a52a2a burlywood deb887 cadetblue 5f9ea0 chartreuse 7fff00 ' +
			'chocolate d2691e coral ff7f50 cornflowerblue 6495ed cornsilk fff8dc crimson dc143c cyan 00ffff darkblue 00008b darkcyan 008b8b ' +
			'darkgoldenrod b8860b darkgray a9a9a9 darkgreen 006400 darkgrey a9a9a9 darkkhaki bdb76b darkmagenta 8b008b darkolivegreen 556b2f ' +
			'darkorange ff8c00 darkorchid 9932cc darkred 8b0000 darksalmon e9967a darkseagreen 8fbc8f darkslateblue 483d8b darkslategray 2f4f4f ' +
			'darkslategrey 2f4f4f darkturquoise 00ced1 darkviolet 9400d3 deeppink ff1493 deepskyblue 00bfff dimgray 696969 dimgrey 696969 ' +
			'dodgerblue 1e90ff firebrick b22222 floralwhite fffaf0 forestgreen 228b22 fuchsia ff00ff gainsboro dcdcdc ghostwhite f8f8ff ' +
			'gold ffd700 goldenrod daa520 gray 808080 green 008000 greenyellow adff2f grey 808080 honeydew f0fff0 hotpink ff69b4 ' +
			'indianred cd5c5c indigo 4b0082 ivory fffff0 khaki f0e68c lavender e6e6fa lavenderblush fff0f5 lawngreen 7cfc00 ' +
			'lemonchiffon fffacd lightblue add8e6 lightcoral f08080 lightcyan e0ffff lightgoldenrodyellow fafad2 lightgray d3d3d3 ' +
			'lightgreen 90ee90 lightgrey d3d3d3 lightpink ffb6c1 lightsalmon ffa07a lightseagreen 20b2aa lightskyblue 87cefa ' +
			'lightslategray 778899 lightslategrey 778899 lightsteelblue b0c4de lightyellow ffffe0 lime 00ff00 limegreen 32cd32 linen faf0e6 ' +
			'magenta ff00ff maroon 800000 mediumaquamarine 66cdaa mediumblue 0000cd mediumorchid ba55d3 mediumpurple 9370db ' +
			'mediumseagreen 3cb371 mediumslateblue 7b68ee mediumspringgreen 00fa9a mediumturquoise 48d1cc mediumvioletred c71585 ' +
			'midnightblue 191970 mintcream f5fffa mistyrose ffe4e1 moccasin ffe4b5 navajowhite ffdead navy 000080 oldlace fdf5e6 ' +
			'olive 808000 olivedrab 6b8e23 orange ffa500 orangered ff4500 orchid da70d6 palegoldenrod eee8aa palegreen 98fb98 ' +
			'paleturquoise afeeee palevioletred db7093 papayawhip ffefd5 peachpuff ffdab9 peru cd853f pink ffc0cb plum dda0dd ' +
			'powderblue b0e0e6 purple 800080 rebeccapurple 663399 red ff0000 rosybrown bc8f8f royalblue 4169e1 saddlebrown 8b4513 ' +
			'salmon fa8072 sandybrown f4a460 seagreen 2e8b57 seashell fff5ee sienna a0522d silver c0c0c0 skyblue 87ceeb slateblue 6a5acd ' +
			'slategray 708090 slategrey 708090 snow fffafa springgreen 00ff7f steelblue 4682b4 tan d2b48c teal 008080 thistle d8bfd8 ' +
			'tomato ff6347 turquoise 40e0d0 violet ee82ee wheat f5deb3 white ffffff whitesmoke f5f5f5 yellow ffff00 yellowgreen 9acd32'
		)
			.split(' ')
			.reduce<[string, string][]>((pairs, token, index, all) => (index % 2 === 0 ? [...pairs, [token, `#${all[index + 1]}`]] : pairs), [])
	)
);

/** Properties (attributes or CSS) whose value is a colour or a paint: these are what {@link listSvgColors} reads and {@link recolorSvg} replaces. */
export const SVG_PAINT_PROPERTIES: readonly string[] = Object.freeze(['fill', 'stroke', 'stop-color', 'flood-color', 'lighting-color', 'color']);
const PAINT_SET: ReadonlySet<string> = new Set(SVG_PAINT_PROPERTIES);

function hex2(value: number): string {
	return Math.round(Math.min(255, Math.max(0, value)))
		.toString(16)
		.padStart(2, '0');
}

/** `#rrggbb` when alpha is 255, else `#rrggbbaa`. */
function toHex(r: number, g: number, b: number, a: number): string {
	const alpha = Math.round(Math.min(255, Math.max(0, a)));
	return `#${hex2(r)}${hex2(g)}${hex2(b)}${alpha === 255 ? '' : hex2(alpha)}`;
}

/** A CSS number or percentage; percentages scale `percentOf`. `null` when not a number. */
function component(token: string, percentOf: number): number | null {
	const match = /^([+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?)(%?)$/u.exec(token);
	if (!match) return null;
	const value = Number(match[1]);
	if (!Number.isFinite(value)) return null;
	return match[2] === '%' ? (value / 100) * percentOf : value;
}

/** Hue in degrees from `<number>` or `<angle>`. */
function hue(token: string): number | null {
	const match = /^([+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?)(deg|rad|grad|turn)?$/u.exec(token);
	if (!match) return null;
	const value = Number(match[1]);
	const factor = match[2] === 'rad' ? 180 / Math.PI : match[2] === 'grad' ? 0.9 : match[2] === 'turn' ? 360 : 1;
	const degrees = value * factor;
	return Number.isFinite(degrees) ? ((degrees % 360) + 360) % 360 : null;
}

/** Arguments of `name(a, b, c)` / `name(a b c / d)`: `[channels, alpha?]`, or `null`. */
function functionArgs(text: string, names: readonly string[]): { channels: string[]; alpha: string | undefined } | null {
	const match = /^([a-z]+)\((.*)\)$/u.exec(text);
	if (!match || !names.includes(match[1]!)) return null;
	const body = match[2]!.trim();
	let channels: string[];
	let alpha: string | undefined;
	if (body.includes(',')) {
		const parts = body.split(',').map((part) => part.trim());
		if (parts.length !== 3 && parts.length !== 4) return null;
		channels = parts.slice(0, 3);
		alpha = parts[3];
	} else {
		const [main, slashAlpha, extra] = body.split('/').map((part) => part.trim());
		if (extra !== undefined || main === undefined) return null;
		channels = main.split(/\s+/u);
		if (channels.length === 4 && slashAlpha === undefined) return null;
		if (channels.length !== 3) return null;
		alpha = slashAlpha;
	}
	if (channels.some((channel) => channel.length === 0) || alpha === '') return null;
	return { channels, alpha };
}

function alphaOf(token: string | undefined): number | null {
	if (token === undefined) return 255;
	const value = component(token, 1);
	return value === null ? null : Math.min(1, Math.max(0, value)) * 255;
}

/**
 * Normalise one CSS colour to `#rrggbb`, or `#rrggbbaa` when it is not fully
 * opaque (lower-case hex). Accepts `#rgb`, `#rgba`, `#rrggbb`, `#rrggbbaa`,
 * `rgb()`/`rgba()` (commas or spaces, numbers 0-255 or percentages, alpha as
 * a number or a percentage), `hsl()`/`hsla()` (hue in deg, rad, grad, turn
 * or a number) and the CSS named colours, case-insensitively. Channels are
 * clamped and rounded. Returns `null` for anything else, including `none`,
 * `transparent`, `currentColor`, `inherit` and `url(...)` paints.
 */
export function normalizeSvgColor(value: string): string | null {
	const text = value.trim().toLowerCase().replace(/\s*!important$/u, '');
	if (text.startsWith('#')) {
		const hex = text.slice(1);
		if (!/^[0-9a-f]+$/u.test(hex)) return null;
		if (hex.length === 3 || hex.length === 4) {
			const [r, g, b, a] = [...hex].map((digit) => Number.parseInt(digit + digit, 16));
			return toHex(r!, g!, b!, a ?? 255);
		}
		if (hex.length === 6 || hex.length === 8) {
			const pairs = hex.match(/../gu)!.map((pair) => Number.parseInt(pair, 16));
			return toHex(pairs[0]!, pairs[1]!, pairs[2]!, pairs[3] ?? 255);
		}
		return null;
	}
	const named = Object.hasOwn(NAMED_COLORS, text) ? NAMED_COLORS[text] : undefined;
	if (named !== undefined) return named;
	const rgb = functionArgs(text, ['rgb', 'rgba']);
	if (rgb) {
		const channels = rgb.channels.map((token) => component(token, 255));
		const alpha = alphaOf(rgb.alpha);
		if (channels.some((channel) => channel === null) || alpha === null) return null;
		return toHex(channels[0]!, channels[1]!, channels[2]!, alpha);
	}
	const hsl = functionArgs(text, ['hsl', 'hsla']);
	if (hsl) {
		const h = hue(hsl.channels[0]!);
		const s = component(hsl.channels[1]!, 1);
		const l = component(hsl.channels[2]!, 1);
		const alpha = alphaOf(hsl.alpha);
		if (h === null || s === null || l === null || alpha === null || !hsl.channels[1]!.endsWith('%') || !hsl.channels[2]!.endsWith('%')) return null;
		const sat = Math.min(1, Math.max(0, s));
		const light = Math.min(1, Math.max(0, l));
		const f = (n: number): number => {
			const k = (n + h / 30) % 12;
			return (light - sat * Math.min(light, 1 - light) * Math.max(-1, Math.min(k - 3, 9 - k, 1))) * 255;
		};
		return toHex(f(0), f(8), f(4), alpha);
	}
	return null;
}

/**
 * Split a paint value into its colour part: a plain colour, or the fallback
 * colour after a `url(#id)` reference. `prefix` is what comes before it and
 * `suffix` a trailing `!important` (kept when the colour is rewritten, so a
 * recolour never changes which declaration wins the cascade).
 */
function paintColor(value: string): { prefix: string; color: string; suffix: string } | null {
	const whole = value.trim();
	const important = /\s*!\s*important$/iu.exec(whole);
	const suffix = important ? important[0] : '';
	const trimmed = important ? whole.slice(0, important.index) : whole;
	const url = /^url\([^)]*\)\s*/iu.exec(trimmed);
	if (url) {
		const rest = trimmed.slice(url[0].length);
		return rest.length > 0 && normalizeSvgColor(rest) !== null ? { prefix: url[0], color: rest, suffix } : null;
	}
	return normalizeSvgColor(trimmed) !== null ? { prefix: '', color: trimmed, suffix } : null;
}

/** One colour an SVG paints with. */
export interface SvgColorUse {
	/** `#rrggbb` or `#rrggbbaa` (see {@link normalizeSvgColor}). */
	color: string;
	/** Occurrences: each attribute, `style` declaration and `<style>` declaration counts once. */
	count: number;
}

type Visitor = (property: string, value: string) => string | undefined;

/** Call `visit` for every paint property value (attributes, `style` attributes, `<style>` rules); a returned string replaces the value. */
function visitPaints(root: XmlElement, visit: Visitor): void {
	for (const element of walkElements(root)) {
		for (const attribute of element.attributes) {
			if (PAINT_SET.has(attribute.name)) {
				const next = visit(attribute.name, attribute.value);
				if (next !== undefined) attribute.value = next;
			} else if (attribute.name === 'style') {
				const { declarations } = parseCssDeclarations(attribute.value);
				let changed = false;
				for (const declaration of declarations) {
					if (!PAINT_SET.has(declaration.property)) continue;
					const next = visit(declaration.property, declaration.value);
					if (next !== undefined) {
						declaration.value = next;
						changed = true;
					}
				}
				if (changed) attribute.value = serializeCssDeclarations(declarations);
			}
		}
		if (element.name === 'style') {
			const text = element.children.map((child) => (child.kind === 'text' ? child.value : '')).join('');
			const { rules } = parseCssStylesheet(text);
			let changed = false;
			for (const rule of rules) {
				for (const declaration of rule.declarations) {
					if (!PAINT_SET.has(declaration.property)) continue;
					const next = visit(declaration.property, declaration.value);
					if (next !== undefined) {
						declaration.value = next;
						changed = true;
					}
				}
			}
			if (changed) element.children = [{ kind: 'text', value: serializeCssStylesheet(rules) }];
		}
	}
}

function parseSanitized(xml: string): XmlElement {
	return parseXml(xml, { ...SVG_LIMITS, maxBytes: Math.max(SVG_LIMITS.maxBytes, xml.length * 4) });
}

/**
 * The distinct colours an SVG paints with, most used first (ties in order
 * of first appearance). Read from {@link SVG_PAINT_PROPERTIES} in attributes,
 * `style` attributes and `<style>` rules; the fallback colour of a
 * `url(#id) <color>` paint counts. Colours are normalised with
 * {@link normalizeSvgColor}, so `#F00`, `red` and `rgb(255 0 0)` are one
 * entry `#ff0000`, while a translucent colour keeps its alpha
 * (`rgba(255,0,0,.5)` is `#ff000080`). `none`, `transparent`, `inherit` and
 * `currentColor` are not colours: `currentColor` paints follow the `color`
 * property, whose values are listed (so recolouring the `color` value
 * recolours them; without any `color` they are black, which cannot be
 * recoloured). Pass sanitised XML.
 * @throws SvgSanitizeError when `xml` is not well-formed.
 */
export function listSvgColors(xml: string): SvgColorUse[] {
	const counts = new Map<string, number>();
	visitPaints(parseSanitized(xml), (_property, value) => {
		const paint = paintColor(value);
		const color = paint ? normalizeSvgColor(paint.color) : null;
		if (color !== null) counts.set(color, (counts.get(color) ?? 0) + 1);
		return undefined;
	});
	return [...counts]
		.map(([color, count], order) => ({ color, count, order }))
		.sort((a, b) => b.count - a.count || a.order - b.order)
		.map(({ color, count }) => ({ color, count }));
}

/**
 * Normalise a recolour map: keys and values through
 * {@link normalizeSvgColor}; entries whose key or value is not a colour, and
 * identity entries (value equal to key), are dropped. Later keys that
 * normalise to the same colour win. Keys come out sorted.
 */
export function normalizeRecolorMap(map: Readonly<Record<string, string>> | undefined): Record<string, string> {
	const entries = new Map<string, string>();
	for (const [from, to] of Object.entries(map ?? {})) {
		const key = normalizeSvgColor(from);
		const value = typeof to === 'string' ? normalizeSvgColor(to) : null;
		if (key === null || value === null) continue;
		if (value === key) entries.delete(key);
		else entries.set(key, value);
	}
	return Object.fromEntries([...entries].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
}

/**
 * The colour `original` becomes under a recolour `target` (both normalised):
 * the target's own alpha when it has one (`#rrggbbaa`), otherwise the
 * target's RGB with the original's alpha. So recolouring the translucent
 * `#ff000080` to `#00ff00` gives `#00ff0080`, while `#00ff00cc` gives
 * `#00ff00cc`. An opaque target is written `#rrggbb` (normalised), so it
 * keeps the original alpha: a translucent colour cannot be made fully
 * opaque by recolouring.
 */
export function recolorTarget(original: string, target: string): string {
	if (target.length === 9) return target;
	return original.length === 9 ? `${target}${original.slice(7)}` : target;
}

/**
 * Replace colours in sanitised SVG markup (CF-206). Every paint value of
 * {@link SVG_PAINT_PROPERTIES} (attributes, `style` attributes, `<style>`
 * rules, `url()` fallbacks) whose normalised colour is a key of the
 * normalised map ({@link normalizeRecolorMap}) is replaced by
 * {@link recolorTarget}, written as `#rrggbb` / `#rrggbbaa`. Keys match the
 * colours {@link listSvgColors} reports, alpha included: `#ff0000` does not
 * match `#ff000080`. A `!important` on a replaced value is kept. All replacements happen in one pass, so
 * `{ a: b, b: a }` swaps colours. Deterministic; the result is re-serialised
 * markup (`xml` itself for an empty or missing map).
 * @throws SvgSanitizeError when `xml` is not well-formed.
 */
export function recolorSvg(xml: string, recolor: Readonly<Record<string, string>> | undefined): string {
	const map = normalizeRecolorMap(recolor);
	if (Object.keys(map).length === 0) return xml;
	const root = parseSanitized(xml);
	visitPaints(root, (_property, value) => {
		const paint = paintColor(value);
		if (!paint) return undefined;
		const original = normalizeSvgColor(paint.color)!;
		const target = map[original];
		return target === undefined ? undefined : `${paint.prefix}${recolorTarget(original, target)}${paint.suffix}`;
	});
	return serializeXml(root);
}

/**
 * Rewrite every paint colour that {@link normalizeSvgColor} reads as its
 * normalised hex (`red` → `#ff0000`, `rgb(0 0 255)` → `#0000ff`), keeping
 * `url()` prefixes and everything else. The renderer applies it before
 * handing markup to PixiJS `Graphics.svg()` (vector mode), whose colour
 * parser does not read every CSS colour syntax. Rendering is unchanged.
 * @throws SvgSanitizeError when `xml` is not well-formed.
 */
export function normalizeSvgPaints(xml: string): string {
	const root = parseSanitized(xml);
	let changed = false;
	visitPaints(root, (_property, value) => {
		const paint = paintColor(value);
		if (!paint) return undefined;
		const next = `${paint.prefix}${normalizeSvgColor(paint.color)!}${paint.suffix}`;
		if (next === value) return undefined;
		changed = true;
		return next;
	});
	return changed ? serializeXml(root) : xml;
}

/** Whether any paint colour of `root` is translucent (`#rrggbbaa` once normalised). */
export function hasTranslucentPaint(root: XmlElement): boolean {
	let found = false;
	visitPaints(root, (_property, value) => {
		const paint = paintColor(value);
		if (paint && normalizeSvgColor(paint.color)!.length === 9) found = true;
		return undefined;
	});
	return found;
}
