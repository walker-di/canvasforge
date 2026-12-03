/**
 * Bound on the size of the tree an SVG draws (CF-206). `SvgLimits.maxElements`
 * counts elements as written; references draw their target again, so a few
 * KB of nested `<use>` (ten `<use>` of a group of ten `<use>` of ...) can
 * expand to billions of elements and hang the browser that rasterises it.
 */
import { countPathDataCommands } from './classify.js';
import { fragmentUrlIds, parseCssDeclarations, parseCssStylesheet, selectorSubjects, type CssSubject } from './css.js';
import { getAttribute, SvgSanitizeError, walkElements, type SvgLimits, type XmlElement } from './xml.js';

/** Marker properties: `marker-mid` draws once per inner vertex, the others once (`marker` sets all three). */
const MARKER_PROPERTIES: ReadonlySet<string> = new Set(['marker', 'marker-start', 'marker-mid', 'marker-end']);

/** Vertices of a shape that takes markers, at least 1. */
function vertexCount(element: XmlElement): number {
	switch (element.name) {
		case 'path':
			return Math.max(1, countPathDataCommands(getAttribute(element, 'd') ?? ''));
		case 'polyline':
		case 'polygon':
			return Math.max(1, Math.ceil(((getAttribute(element, 'points') ?? '').match(/[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?/gu)?.length ?? 0) / 2));
		case 'line':
			return 2;
		default:
			return 1;
	}
}

/** A reference made by a property (`href`, `fill`, `marker-mid`, ...) to an element id. */
interface Reference {
	property: string;
	id: string;
}

function referencesOfValue(property: string, value: string, out: Reference[]): void {
	for (const id of fragmentUrlIds(value)) out.push({ property, id });
}

/** How many times a reference by `property` draws its target per drawing of `element`. */
function timesDrawn(property: string, element: XmlElement): number {
	if (!MARKER_PROPERTIES.has(property)) return 1;
	if (property === 'marker') return 2 + vertexCount(element);
	return property === 'marker-mid' ? vertexCount(element) : 1;
}

/** One index key per selector subject: its first id, else its first class, else its type. */
function subjectKey(subject: CssSubject): string {
	if (subject.ids.length > 0) return `#${subject.ids[0]!}`;
	if (subject.classes.length > 0) return `.${subject.classes[0]!}`;
	return subject.type ?? '';
}

/** Keys under which rules that could apply to `element` are indexed. */
function elementKeys(element: XmlElement): string[] {
	const keys = [element.name];
	const id = getAttribute(element, 'id');
	if (id !== undefined) keys.push(`#${id}`);
	for (const name of (getAttribute(element, 'class') ?? '').split(/\s+/u)) if (name.length > 0) keys.push(`.${name}`);
	return [...new Set(keys)];
}

/**
 * Throw when `root` (sanitised, unprefixed element names) draws more than
 * `limits.maxExpandedElements` elements once references are expanded:
 * every element counts once plus, for each reference it makes, the expanded
 * size of the target (`href="#id"` on `<use>`, gradients, `<pattern>`,
 * `<textPath>`, `<filter>`, `<image>`; `url(#id)` in any attribute, `style`
 * declaration or `<style>` rule whose subject could match it; markers once
 * per vertex for `marker-mid`). This over-counts what browsers draw (paint
 * servers are often drawn once per user), never under-counts. A reference
 * back into its own expansion (a cycle) counts nothing more: browsers do not
 * draw it. Reference chains deeper than 16 x `maxDepth` are `too_deep`.
 * @throws SvgSanitizeError `too_many_elements` or `too_deep`.
 */
export function checkSvgExpansion(root: XmlElement, limits: Readonly<SvgLimits>): void {
	const limit = limits.maxExpandedElements;
	const byId = new Map<string, XmlElement>();
	const styles: XmlElement[] = [];
	for (const element of walkElements(root)) {
		const id = getAttribute(element, 'id');
		if (id !== undefined && !byId.has(id)) byId.set(id, element);
		if (element.name === 'style') styles.push(element);
	}
	// `<style>` declarations with a reference, indexed by one key of each selector subject. An
	// element takes those of all its keys, whether or not the rest of the selector matches (an
	// over-count). Only references to existing ids are kept, so each one taken adds at least one
	// element to the count: the work stays bounded by the limit.
	const sheetReferences = new Map<string, Reference[]>();
	for (const style of styles) {
		const text = style.children.map((child) => (child.kind === 'text' ? child.value : '')).join('');
		for (const rule of parseCssStylesheet(text).rules) {
			const references: Reference[] = [];
			for (const declaration of rule.declarations) referencesOfValue(declaration.property, declaration.value, references);
			const existing = references.filter((reference) => byId.has(reference.id));
			if (existing.length === 0) continue;
			for (const key of new Set((selectorSubjects(rule.selector) ?? []).map(subjectKey))) {
				const list = sheetReferences.get(key) ?? [];
				list.push(...existing);
				sheetReferences.set(key, list);
			}
		}
	}

	/** Distinct (property, id) references of `element`: its attributes, `style` and matching `<style>` rules. */
	const referencesOf = (element: XmlElement): Reference[] => {
		const out: Reference[] = [];
		for (const attribute of element.attributes) {
			if (attribute.name === 'href') {
				const value = attribute.value.trim();
				if (value.startsWith('#')) out.push({ property: 'href', id: value.slice(1) });
			} else if (attribute.name === 'style') {
				for (const declaration of parseCssDeclarations(attribute.value).declarations) referencesOfValue(declaration.property, declaration.value, out);
			} else referencesOfValue(attribute.name, attribute.value, out);
		}
		for (const key of elementKeys(element)) out.push(...(sheetReferences.get(key) ?? []));
		// Duplicates (many rules naming the same target) draw it once; without this, references
		// to an element that is being expanded (counted as 0) could be repeated without bound.
		const seen = new Set<string>();
		return out.filter((reference) => {
			const key = `${reference.property}\n${reference.id}`;
			if (seen.has(key)) return false;
			seen.add(key);
			return true;
		});
	};

	const refsCache = new Map<XmlElement, Reference[]>();
	const referencesOfCached = (element: XmlElement): Reference[] => {
		let cached = refsCache.get(element);
		if (!cached) {
			cached = referencesOf(element);
			refsCache.set(element, cached);
		}
		return cached;
	};

	const maxChain = limits.maxDepth * 16;
	const sizes = new Map<XmlElement, number>();
	const active = new Map<XmlElement, number>();
	const tooMany = (): SvgSanitizeError =>
		new SvgSanitizeError('too_many_elements', `the SVG draws more than ${limit} elements once its references (<use>, patterns, markers, ...) are expanded`);
	const size = (element: XmlElement, depth: number): readonly [number, number] => {
		const known = sizes.get(element);
		if (known !== undefined) return [known, Number.POSITIVE_INFINITY];
		const activeDepth = active.get(element);
		if (activeDepth !== undefined) return [0, activeDepth];
		if (depth > maxChain) throw new SvgSanitizeError('too_deep', `the SVG's references are nested more than ${maxChain} levels deep`);
		active.set(element, depth);
		let total = 1;
		let minDep = Number.POSITIVE_INFINITY;
		for (const child of element.children) {
			if (child.kind !== 'element') continue;
			const [sub, subMin] = size(child, depth + 1);
			if (subMin < minDep) minDep = subMin;
			total += sub;
			if (total > limit) throw tooMany();
		}
		for (const reference of referencesOfCached(element)) {
			const target = byId.get(reference.id);
			if (!target) continue;
			const [sub, subMin] = size(target, depth + 1);
			if (subMin < minDep) minDep = subMin;
			total += timesDrawn(reference.property, element) * sub;
			if (total > limit) throw tooMany();
		}
		active.delete(element);
		// Only memoize when no reference bypassed an ancestor still open above `element` on the stack;
		// otherwise the partial cycle-broken count would undercount later non-cyclic callers.
		if (minDep >= depth) sizes.set(element, total);
		return [total, minDep];
	};
	size(root, 0);
}
