/**
 * Embedding an SVG asset inside the exported document (svg nodes): the
 * markup is sanitised again (CF-206 sanitiser), recoloured like the
 * renderer recolours it, then scoped so several embedded SVGs never collide
 * with each other or with the exporter's own ids:
 *
 * - every `id` gets the per-node prefix, and so does every same-document
 *   reference to it (`href="#id"`, `url(#id)` in attributes, `style`
 *   attributes and `<style>` sheets), `#id` selectors and `id` attribute
 *   selectors (`[id="a"]`, `[id^=a]`, ...);
 * - every `<style>` selector is scoped under the embedded root's own id
 *   (`#<root> <selector>`), so even a type or class selector such as
 *   `path {...}` or `.st0 {...}` reaches only this asset's content. Class
 *   names therefore stay as they are (class attribute selectors keep
 *   matching).
 *
 * The node's opacity is applied as the renderer applies it: one group
 * opacity on the nested root for a texture-mode node (one sprite), and
 * multiplied into the fill and stroke opacity of every shape for a node
 * drawn as vectors (PixiJS multiplies a container's alpha into each
 * primitive, so overlapping shapes of the asset show through each other).
 */
import { SVG_LIMITS, explainSvgClassification, parseXml, recolorSvg, sanitizeSvg, serializeXml, type XmlElement } from '@canvasforge/core';
import { num } from './format.js';

const URL_REFERENCE = /url\(\s*(['"]?)#([^'")\s]+)\1\s*\)/gu;

/** Elements PixiJS's `Graphics.svg()` draws (core `classify` `SHAPES`). */
const SHAPES: ReadonlySet<string> = new Set(['path', 'rect', 'circle', 'ellipse', 'line', 'polyline', 'polygon']);

/** Thrown by {@link embedSvg} when the asset would nest deeper than core `parseXml` reads (`SVG_LIMITS.maxDepth`). */
export class SvgEmbedDepthError extends Error {
	constructor(message: string) {
		super(message);
		this.name = 'SvgEmbedDepthError';
	}
}

function prefixUrls(value: string, prefix: string, origRootId?: string, rootId?: string): string {
	return value.replace(URL_REFERENCE, (_match, _quote: string, id: string) => `url(#${origRootId !== undefined && rootId !== undefined && id === origRootId ? rootId : `${prefix}${id}`})`);
}

/** The value an attribute gets in the scoped asset (`scopeElement`). */
function scopedValue(name: string, value: string, prefix: string, origRootId?: string, rootId?: string, isRoot = false): string {
	if (name === 'id') return isRoot && rootId !== undefined ? rootId : `${prefix}${value}`;
	if (name === 'class') return value;
	if (name === 'href' || name === 'xlink:href') {
		const trimmed = value.trim();
		if (!trimmed.startsWith('#')) return value;
		const ref = trimmed.slice(1);
		return origRootId !== undefined && rootId !== undefined && ref === origRootId ? `#${rootId}` : `#${prefix}${ref}`;
	}
	return prefixUrls(value, prefix, origRootId, rootId);
}

/** Whether a non-empty start of `value` (shorter than `value`) is an end of `prefix`: a substring match could then cross into the prefix. */
function overlapsPrefixEnd(value: string, prefix: string): boolean {
	for (let k = 1; k < value.length; k++) if (prefix.endsWith(value.slice(0, k))) return true;
	return false;
}

const ATTRIBUTE_SELECTOR = /\[\s*([A-Za-z_-][\w-]*(?::[A-Za-z_-][\w-]*)?)(?:\s*([~|^$*]?=)\s*("[^"]*"|'[^']*'|[\w-]+)(?:\s+([isIS]))?)?\s*\]/gu;

/**
 * Rewrite the attribute selectors of one compound list for the scoped
 * attribute values, or `null` when one cannot be rewritten exactly (an `id`
 * suffix or substring match that could reach into the prefix).
 */
function renameAttributeSelectors(selector: string, prefix: string, origRootId?: string, rootId?: string): string | null {
	let exact = true;
	const out = selector.replace(ATTRIBUTE_SELECTOR, (_whole, name: string, operator: string | undefined, quoted: string | undefined, flag: string | undefined) => {
		if (operator === undefined || quoted === undefined) return `[${name}]`;
		const value = quoted.startsWith('"') || quoted.startsWith("'") ? quoted.slice(1, -1) : quoted;
		const fold = flag?.toLowerCase() === 'i';
		let renamed: string;
		if (name === 'id') {
			const matchesRoot = origRootId !== undefined && rootId !== undefined && (fold ? value.toLowerCase() === origRootId.toLowerCase() : value === origRootId);
			switch (operator) {
				case '$=':
					if (overlapsPrefixEnd(fold ? value.toLowerCase() : value, fold ? prefix.toLowerCase() : prefix)) exact = false;
					renamed = value;
					break;
				case '*=': {
					const valCmp = fold ? value.toLowerCase() : value;
					const preCmp = fold ? prefix.toLowerCase() : prefix;
					if ((valCmp !== '' && preCmp.includes(valCmp)) || overlapsPrefixEnd(valCmp, preCmp)) exact = false;
					renamed = value;
					break;
				}
				case '=':
					renamed = matchesRoot ? rootId : value.replace(/\S+/gu, (token) => `${prefix}${token}`);
					break;
				default:
					// `~=`, `^=`, `|=`: the prefix is added in front of every token.
					renamed = value.replace(/\S+/gu, (token) =>
						origRootId !== undefined && rootId !== undefined && operator === '~=' && (fold ? token.toLowerCase() === origRootId.toLowerCase() : token === origRootId)
							? rootId
							: `${prefix}${token}`
					);
			}
		} else if (operator === '=') renamed = scopedValue(name, value, prefix, origRootId, rootId);
		else renamed = value;
		return `[${name}${operator}"${renamed.replace(/"/gu, '')}"${flag ? ` ${flag}` : ''}]`;
	});
	return exact ? out : null;
}

/** Rename `#id` tokens of one selector outside attribute selectors, and the values of its attribute selectors. */
function renameSelector(selector: string, prefix: string, origRootId?: string, rootId?: string): string | null {
	let out = '';
	let depth = 0;
	for (let i = 0; i < selector.length; i++) {
		const character = selector[i] as string;
		if (character === '[') depth++;
		else if (character === ']') depth = Math.max(0, depth - 1);
		out += character;
		if (depth === 0 && character === '#' && /[A-Za-z_-]/u.test(selector[i + 1] ?? '')) {
			const rest = /^[A-Za-z_-][\w-]*/u.exec(selector.slice(i + 1))?.[0] ?? '';
			if (origRootId !== undefined && rootId !== undefined && rest === origRootId) {
				out += rootId;
				i += rest.length;
			} else {
				out += prefix;
			}
		}
	}
	return renameAttributeSelectors(out, prefix, origRootId, rootId);
}

/** Split a selector list on commas outside attribute selectors. */
function splitSelectors(list: string): string[] {
	const parts: string[] = [];
	let depth = 0;
	let start = 0;
	for (let i = 0; i < list.length; i++) {
		const character = list[i];
		if (character === '[') depth++;
		else if (character === ']') depth = Math.max(0, depth - 1);
		else if (character === ',' && depth === 0) {
			parts.push(list.slice(start, i));
			start = i + 1;
		}
	}
	parts.push(list.slice(start));
	return parts.map((part) => part.trim()).filter((part) => part.length > 0);
}

/** Split the first compound selector from any following combinator + rest (respecting `[...]`). */
function splitFirstCompound(selector: string): { head: string; tail: string } {
	let depth = 0;
	for (let i = 0; i < selector.length; i++) {
		const ch = selector[i] as string;
		if (ch === '[') depth++;
		else if (ch === ']') depth = Math.max(0, depth - 1);
		else if (depth === 0 && (ch === ' ' || ch === '\t' || ch === '>' || ch === '+' || ch === '~')) {
			return { head: selector.slice(0, i), tail: selector.slice(i) };
		}
	}
	return { head: selector, tail: '' };
}

/** Options for root-aware selector scoping in {@link scopeStylesheet}. */
export interface ScopeStylesheetOptions {
	origRootId?: string;
	rootClasses?: ReadonlySet<string>;
	rootAttrs?: ReadonlySet<string>;
}

/**
 * Scope a sanitised style sheet (`selector{declarations}` per line, as the
 * CF-206 sanitiser writes it) under `#rootId`, renaming ids. Selectors that
 * cannot be renamed exactly are left out and counted in `dropped`.
 */
export function scopeStylesheet(sheet: string, prefix: string, rootId: string, options?: ScopeStylesheetOptions): { sheet: string; dropped: number } {
	const rules: string[] = [];
	let dropped = 0;
	const rootIdPattern = new RegExp(`#${rootId.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&')}(?![\\w-])`, 'u');
	for (const match of sheet.matchAll(/([^{}]+)\{([^{}]*)\}/gu)) {
		const selectors: string[] = [];
		for (const selector of splitSelectors(match[1] as string)) {
			const renamed = renameSelector(selector, prefix, options?.origRootId, rootId);
			if (renamed === null) {
				dropped++;
				continue;
			}
			const { head, tail } = splitFirstCompound(renamed);
			const headWithoutAttrs = head.replace(/\[[^\]]*\]/gu, '');
			if (rootIdPattern.test(headWithoutAttrs) || head.includes(`[id="${rootId}"`)) {
				selectors.push(renamed);
				continue;
			}
			const typeMatch = /^([A-Za-z][\w-]*)/u.exec(head);
			const type = typeMatch?.[1];
			if (type === undefined || type === 'svg') {
				const headNoType = type ? head.slice(type.length) : head;
				const hasOtherId = /#[A-Za-z_-][\w-]*/u.test(headWithoutAttrs);
				const classes = [...headWithoutAttrs.matchAll(/\.([\w-]+)/gu)].map((m) => m[1] as string);
				const attrs = [...head.matchAll(/\[\s*([A-Za-z_-][\w-]*(?::[A-Za-z_-][\w-]*)?)/gu)].map((m) => m[1] as string);
				const matchesRoot =
					!hasOtherId &&
					(type === 'svg'
						? (classes.length === 0 && attrs.length === 0) ||
							(classes.every((c) => options?.rootClasses?.has(c) === true) && attrs.every((a) => options?.rootAttrs?.has(a) === true))
						: (classes.length > 0 || attrs.length > 0) &&
							classes.every((c) => options?.rootClasses?.has(c) === true) &&
							attrs.every((a) => options?.rootAttrs?.has(a) === true));
				if (matchesRoot) selectors.push(`#${rootId}${headNoType}${tail}`);
			}
			selectors.push(`#${rootId} ${renamed}`);
		}
		if (selectors.length === 0) continue;
		rules.push(`${selectors.join(',')}{${prefixUrls(match[2] as string, prefix, options?.origRootId, rootId)}}`);
	}
	return { sheet: rules.join('\n'), dropped };
}

interface ScopeState {
	prefix: string;
	rootId: string;
	origRootId: string | undefined;
	rootClasses: ReadonlySet<string>;
	rootAttrs: ReadonlySet<string>;
	ids: string[];
	dropped: number;
}

function scopeElement(element: XmlElement, state: ScopeState, isRoot = false): void {
	for (const attribute of element.attributes) {
		attribute.value = scopedValue(attribute.name, attribute.value, state.prefix, state.origRootId, state.rootId, isRoot);
		if (attribute.name === 'id' && !isRoot) state.ids.push(attribute.value);
	}
	if (element.name === 'style' || element.name.endsWith(':style')) {
		const sheet = element.children.map((child) => (child.kind === 'text' ? child.value : '')).join('');
		const scoped = scopeStylesheet(sheet, state.prefix, state.rootId, {
			...(state.origRootId !== undefined ? { origRootId: state.origRootId } : {}),
			rootClasses: state.rootClasses,
			rootAttrs: state.rootAttrs
		});
		state.dropped += scoped.dropped;
		element.children = [{ kind: 'text', value: scoped.sheet }];
		return;
	}
	for (const child of element.children) if (child.kind === 'element') scopeElement(child, state, false);
}

/** Depth of the deepest element of a tree (the root is 1). */
function treeDepth(element: XmlElement): number {
	let deepest = 0;
	for (const child of element.children) if (child.kind === 'element') deepest = Math.max(deepest, treeDepth(child));
	return deepest + 1;
}

/** A paint opacity value in `[0, 1]` (anything else reads as 1). */
function opacityValue(value: string | undefined): number {
	if (value === undefined) return 1;
	const number = Number(value.trim());
	return Number.isFinite(number) ? Math.min(1, Math.max(0, number)) : 1;
}

/** Declared value of `property` on an element: its `style` declaration, else its attribute. */
function declared(element: XmlElement, property: string): string | undefined {
	const style = element.attributes.find((attribute) => attribute.name === 'style')?.value;
	if (style !== undefined) {
		let found: string | undefined;
		for (const declaration of style.split(';')) {
			const colon = declaration.indexOf(':');
			if (colon > 0 && declaration.slice(0, colon).trim().toLowerCase() === property) found = declaration.slice(colon + 1).replace(/!\s*important/iu, '').trim();
		}
		if (found !== undefined) return found;
	}
	return element.attributes.find((attribute) => attribute.name === property)?.value;
}

/**
 * Multiply `alpha` into the fill and stroke opacity of every shape (CSS
 * inheritance of `fill-opacity` / `stroke-opacity` followed), appended to
 * its `style` so it wins over attributes and sheets.
 */
function multiplyPaintAlpha(element: XmlElement, alpha: number, inherited: { fill: number; stroke: number }): void {
	const own = { fill: opacityValue(declared(element, 'fill-opacity') ?? String(inherited.fill)), stroke: opacityValue(declared(element, 'stroke-opacity') ?? String(inherited.stroke)) };
	const local = element.name.slice(element.name.indexOf(':') + 1);
	if (SHAPES.has(local)) {
		const extra = `fill-opacity:${num(own.fill * alpha, 6)};stroke-opacity:${num(own.stroke * alpha, 6)}`;
		const style = element.attributes.find((attribute) => attribute.name === 'style');
		if (style) {
			const keptDecls = style.value
				.split(';')
				.map((decl) => decl.trim())
				.filter((decl) => {
					if (decl === '') return false;
					const colon = decl.indexOf(':');
					if (colon <= 0) return true;
					const prop = decl.slice(0, colon).trim().toLowerCase();
					return prop !== 'fill-opacity' && prop !== 'stroke-opacity';
				});
			style.value = keptDecls.length === 0 ? extra : `${keptDecls.join(';')};${extra}`;
		} else element.attributes.push({ name: 'style', value: extra });
	}
	for (const child of element.children) if (child.kind === 'element') multiplyPaintAlpha(child, alpha, own);
}

/** Root attributes the exporter sets itself (or that only make sense on a standalone document). */
const ROOT_DROPPED = new Set(['id', 'x', 'y', 'width', 'height', 'xmlns', 'xmlns:xlink', 'version', 'baseProfile']);

/** Options of {@link embedSvg}. */
export interface EmbedSvgOptions {
	/** Prefix of every id of the asset. */
	prefix: string;
	/** Id of the nested root (selectors are scoped under it). */
	rootId: string;
	/** Node box, positive. */
	width: number;
	height: number;
	/** Effective alpha of the node (layer x groups x node), `0..1`. */
	alpha: number;
	/** The node asks for vector mode (the renderer then draws it as vectors when the recoloured markup classifies as vector). */
	vectorRequested: boolean;
	/** Depth of the nested root in the output document (the output root is 1). */
	depth: number;
}

/** Result of {@link embedSvg}. */
export interface EmbeddedSvg {
	markup: string;
	/** Every id written inside the asset (the root id excluded). */
	ids: string[];
	/** `<style>` selectors left out because they could not be scoped exactly. */
	droppedSelectors: number;
	/** Whether the renderer draws the asset as vectors (opacity per shape) rather than as a texture. */
	vector: boolean;
}

/**
 * The nested `<svg>` of an svg node: `markup` sanitised, recoloured with
 * `recolor` (core `recolorSvg`, the renderer's recolour), sanitised again,
 * scoped with `prefix` (see the module notes), with the root at
 * `0, 0, width x height` (the node box; the asset's `viewBox` and
 * `preserveAspectRatio` give the same viewport mapping as the renderer's
 * `svgViewportTransform`, and a nested `<svg>` clips to its viewport like
 * the renderer clips vector content to the node box).
 * @throws SvgSanitizeError when the markup is rejected.
 * @throws SvgEmbedDepthError when the asset at `depth` would nest deeper than `SVG_LIMITS.maxDepth`.
 */
export function embedSvg(markup: string, recolor: Readonly<Record<string, string>> | undefined, options: EmbedSvgOptions): EmbeddedSvg {
	const sanitized = sanitizeSvg(markup);
	const recolored = recolor && Object.keys(recolor).length > 0 ? recolorSvg(sanitized, recolor) : sanitized;
	// The renderer classifies the recoloured markup of its sanitised asset (renderer-pixi `svgUsesTexture`).
	const vector = options.vectorRequested && explainSvgClassification(recolored).mode === 'vector';
	const root = parseXml(recolored === sanitized ? sanitized : sanitizeSvg(recolored));
	const deepest = options.depth + treeDepth(root) - 1;
	if (deepest > SVG_LIMITS.maxDepth) {
		throw new SvgEmbedDepthError(`its elements would nest ${deepest} levels deep in the export (more than ${SVG_LIMITS.maxDepth})`);
	}
	const origRootId = root.attributes.find((attribute) => attribute.name === 'id')?.value;
	const rootClassAttr = root.attributes.find((attribute) => attribute.name === 'class')?.value ?? '';
	const rootClasses = new Set(rootClassAttr.trim().split(/\s+/u).filter((c) => c.length > 0));
	const rootAttrs = new Set(root.attributes.map((attribute) => attribute.name).filter((name) => !ROOT_DROPPED.has(name) && !name.startsWith('xmlns:')));
	const state: ScopeState = { prefix: options.prefix, rootId: options.rootId, origRootId, rootClasses, rootAttrs, ids: [], dropped: 0 };
	scopeElement(root, state, true);
	const alpha = Math.min(1, Math.max(0, options.alpha));
	if (vector && alpha < 1) multiplyPaintAlpha(root, alpha, { fill: 1, stroke: 1 });
	const kept = root.attributes.filter((attribute) => !ROOT_DROPPED.has(attribute.name) && !attribute.name.startsWith('xmlns:'));
	if (!vector && alpha < 1) {
		// One sprite: a group opacity, multiplied with the asset's own root opacity.
		const index = kept.findIndex((attribute) => attribute.name === 'opacity');
		const own = index < 0 ? 1 : opacityValue((kept[index] as { value: string }).value);
		if (index >= 0) kept.splice(index, 1);
		kept.push({ name: 'opacity', value: num(own * alpha) });
	}
	root.name = 'svg';
	root.attributes = [
		{ name: 'id', value: options.rootId },
		{ name: 'x', value: '0' },
		{ name: 'y', value: '0' },
		{ name: 'width', value: num(options.width) },
		{ name: 'height', value: num(options.height) },
		...kept
	];
	return { markup: serializeXml(root), ids: state.ids, droppedSelectors: state.dropped, vector };
}
