/**
 * Rewrites the parts of a toSVG document svg2pdf.js 2.9 cannot draw, in
 * place, before it is drawn on a page:
 *
 * - `mask` (CanvasForge masks are stencils: the target's coverage, whatever
 *   its colours) becomes `clip-path`: the target's coverage as a
 *   `<clipPath>` path (a stroked rect, ellipse or circle: its outline grown
 *   by half the stroke, and without a fill the ring between the outline
 *   grown and shrunk, even-odd); an inverse mask becomes one even-odd path
 *   (the mask region minus that coverage); intersected masks become nested
 *   clipped groups. A stroked path or polygon target clips to its fill
 *   area only, and without a fill the mask is left out (`mask_approximated`).
 * - `mix-blend-mode` is removed (`blend_dropped`).
 * - `filter` is removed (`filter_dropped`): toPDF rasterizes filtered nodes
 *   when it has a `rasterize` callback, so this only happens without one.
 */
import type { PdfExportWarningReason } from './errors.js';

const SVG_NS = 'http://www.w3.org/2000/svg';
const SHAPES = new Set(['rect', 'ellipse', 'circle', 'polygon', 'polyline', 'path']);

type Matrix = [number, number, number, number, number, number];
const IDENTITY: Matrix = [1, 0, 0, 1, 0, 0];

/** Reports one rewrite (`nodeId` from the nearest `data-cf-node`, '' when none). */
export type DomWarn = (nodeId: string, reason: PdfExportWarningReason, message: string) => void;

function multiply(a: Matrix, b: Matrix): Matrix {
	return [a[0] * b[0] + a[2] * b[1], a[1] * b[0] + a[3] * b[1], a[0] * b[2] + a[2] * b[3], a[1] * b[2] + a[3] * b[3], a[0] * b[4] + a[2] * b[5] + a[4], a[1] * b[4] + a[3] * b[5] + a[5]];
}

function invert(m: Matrix): Matrix | null {
	const det = m[0] * m[3] - m[1] * m[2];
	if (!Number.isFinite(det) || Math.abs(det) < 1e-12) return null;
	return [m[3] / det, -m[1] / det, -m[2] / det, m[0] / det, (m[2] * m[5] - m[3] * m[4]) / det, (m[1] * m[4] - m[0] * m[5]) / det];
}

/** A `transform` attribute of `matrix(...)` / `translate(...)` / `scale(...)` functions (what toSVG writes), or `null`. */
export function parseTransform(value: string | null): Matrix | null {
	if (value === null || value.trim() === '') return IDENTITY;
	let out = IDENTITY;
	const pattern = /\s*(matrix|translate|scale)\s*\(([^)]*)\)\s*,?/gy;
	let consumed = 0;
	for (let match = pattern.exec(value); match; match = pattern.exec(value)) {
		consumed = pattern.lastIndex;
		const args = (match[2] as string)
			.trim()
			.split(/[\s,]+/)
			.filter((part) => part !== '')
			.map(Number);
		if (args.some((n) => !Number.isFinite(n))) return null;
		let m: Matrix;
		if (match[1] === 'matrix') {
			if (args.length !== 6) return null;
			m = args as Matrix;
		} else if (match[1] === 'translate') m = [1, 0, 0, 1, args[0] ?? 0, args[1] ?? 0];
		else m = [args[0] ?? 1, 0, 0, args[1] ?? args[0] ?? 1, 0, 0];
		out = multiply(out, m);
	}
	return consumed === value.length ? out : null;
}

const n = (value: number): string => String(Math.round(value * 1000) / 1000);

/** Path data of a rect, rounded when `rx` and `ry` are both > 0. */
function rectPath(x: number, y: number, w: number, h: number, rx: number, ry: number): string {
	if (!(w > 0 && h > 0)) return '';
	rx = Math.min(rx, w / 2);
	ry = Math.min(ry, h / 2);
	if (!(rx > 0 && ry > 0)) return `M${n(x)} ${n(y)}H${n(x + w)}V${n(y + h)}H${n(x)}Z`;
	return (
		`M${n(x + rx)} ${n(y)}H${n(x + w - rx)}A${n(rx)} ${n(ry)} 0 0 1 ${n(x + w)} ${n(y + ry)}V${n(y + h - ry)}` +
		`A${n(rx)} ${n(ry)} 0 0 1 ${n(x + w - rx)} ${n(y + h)}H${n(x + rx)}A${n(rx)} ${n(ry)} 0 0 1 ${n(x)} ${n(y + h - ry)}` +
		`V${n(y + ry)}A${n(rx)} ${n(ry)} 0 0 1 ${n(x + rx)} ${n(y)}Z`
	);
}

/** Path data of an ellipse. */
function ellipsePath(cx: number, cy: number, rx: number, ry: number): string {
	if (!(rx > 0 && ry > 0)) return '';
	return `M${n(cx - rx)} ${n(cy)}A${n(rx)} ${n(ry)} 0 1 0 ${n(cx + rx)} ${n(cy)}A${n(rx)} ${n(ry)} 0 1 0 ${n(cx - rx)} ${n(cy)}Z`;
}

const numAttr = (el: Element, name: string, fallback = 0): number => {
	const value = Number.parseFloat(el.getAttribute(name) ?? '');
	return Number.isFinite(value) ? value : fallback;
};

/** A rect's corner radii (SVG rules: one of `rx` / `ry` stands for both), clamped to half its sides. */
function rectRadii(el: Element): { rx: number; ry: number } {
	const w = numAttr(el, 'width');
	const h = numAttr(el, 'height');
	let rx = Math.min(numAttr(el, 'rx', Number.NaN), w / 2);
	let ry = Math.min(numAttr(el, 'ry', Number.NaN), h / 2);
	if (Number.isNaN(rx)) rx = Number.isNaN(ry) ? 0 : ry;
	if (Number.isNaN(ry)) ry = rx;
	return { rx, ry };
}

/** SVG path data of a basic shape element (in its own user space), or `null` when it is not one. */
export function shapePathData(el: Element): string | null {
	const num = (name: string, fallback = 0): number => {
		const value = Number.parseFloat(el.getAttribute(name) ?? '');
		return Number.isFinite(value) ? value : fallback;
	};
	switch (el.localName) {
		case 'path':
			return el.getAttribute('d');
		case 'rect': {
			const { rx, ry } = rectRadii(el);
			return rectPath(num('x'), num('y'), num('width'), num('height'), rx, ry);
		}
		case 'ellipse':
		case 'circle': {
			const r = el.localName === 'circle' ? num('r') : Number.NaN;
			return ellipsePath(num('cx'), num('cy'), Number.isNaN(r) ? num('rx') : r, Number.isNaN(r) ? num('ry') : r);
		}
		case 'polygon':
		case 'polyline': {
			const values = (el.getAttribute('points') ?? '')
				.trim()
				.split(/[\s,]+/)
				.filter((part) => part !== '')
				.map(Number);
			if (values.length < 4) return '';
			let d = `M${n(values[0] as number)} ${n(values[1] as number)}`;
			for (let i = 2; i + 1 < values.length; i += 2) d += `L${n(values[i] as number)} ${n(values[i + 1] as number)}`;
			return el.localName === 'polygon' ? `${d}Z` : d;
		}
		default:
			return null;
	}
}

function nodeIdOf(el: Element | null): string {
	for (let current = el; current; current = current.parentElement) {
		const id = current.getAttribute('data-cf-node');
		if (id) return id;
	}
	return '';
}

/** The stroke width of a stroked element, 0 when it has no stroke. */
function strokeWidth(el: Element): number {
	const stroke = el.getAttribute('stroke');
	if (stroke === null || stroke === 'none') return 0;
	const width = Number.parseFloat(el.getAttribute('stroke-width') ?? '1');
	return Number.isFinite(width) && width > 0 ? width : 0;
}

function isFilled(el: Element): boolean {
	return el.getAttribute('fill') !== 'none';
}

/**
 * What a mask target covers, as path data in its own user space: its fill
 * area, plus its stroke for a rect, ellipse or circle (the outline grown
 * by half the stroke width; without a fill, the ring between that and the
 * outline shrunk by half the stroke width, `evenodd`). `d` is `''` when it
 * covers nothing. `null`: a stroke-only path or polygon, whose stroke area
 * a clip cannot express. `approximate`: a stroked, filled path or polygon
 * (its stroke is left out).
 */
function coverage(el: Element): { d: string; evenodd: boolean; approximate: boolean } | null {
	const filled = isFilled(el);
	const stroke = strokeWidth(el);
	if (stroke === 0) return { d: filled ? (shapePathData(el) ?? '') : '', evenodd: false, approximate: false };
	const half = stroke / 2;
	if (el.localName === 'rect') {
		const x = numAttr(el, 'x');
		const y = numAttr(el, 'y');
		const w = numAttr(el, 'width');
		const h = numAttr(el, 'height');
		const { rx, ry } = rectRadii(el);
		const round = rx > 0 && ry > 0;
		// Sharp corners stay sharp outside with a miter join (toSVG's default), round with a round join.
		const joinRadius = el.getAttribute('stroke-linejoin') === 'round' ? half : 0;
		const outer = rectPath(x - half, y - half, w + stroke, h + stroke, round ? rx + half : joinRadius, round ? ry + half : joinRadius);
		const inner = filled ? '' : rectPath(x + half, y + half, w - stroke, h - stroke, round ? Math.max(0, rx - half) : 0, round ? Math.max(0, ry - half) : 0);
		return { d: outer + inner, evenodd: !filled, approximate: false };
	}
	if (el.localName === 'ellipse' || el.localName === 'circle') {
		const cx = numAttr(el, 'cx');
		const cy = numAttr(el, 'cy');
		const rx = el.localName === 'circle' ? numAttr(el, 'r') : numAttr(el, 'rx');
		const ry = el.localName === 'circle' ? numAttr(el, 'r') : numAttr(el, 'ry');
		// The offset curves of an ellipse are drawn as ellipses (exact for a circle, within a fraction of the stroke otherwise).
		const outer = ellipsePath(cx, cy, rx + half, ry + half);
		const inner = filled ? '' : ellipsePath(cx, cy, rx - half, ry - half);
		return { d: outer + inner, evenodd: !filled, approximate: false };
	}
	if (!filled) return null;
	return { d: shapePathData(el) ?? '', evenodd: false, approximate: true };
}

interface MaskShape {
	el: Element;
	matrix: Matrix | null;
	transform: string;
}

/** The shapes of a mask's content with their transforms (relative to the mask), and the next mask of an intersection chain. */
function readMask(mask: Element): { shapes: MaskShape[]; region: Element | null; next: string | null; unknown: boolean } {
	const shapes: MaskShape[] = [];
	let region: Element | null = null;
	let next: string | null = null;
	let unknown = false;
	const visit = (el: Element, transforms: string[], matrix: Matrix | null): void => {
		for (const child of Array.from(el.children)) {
			const own = child.getAttribute('transform');
			const ownMatrix = parseTransform(own);
			const childMatrix = matrix && ownMatrix ? multiply(matrix, ownMatrix) : null;
			const list = own ? [...transforms, own] : transforms;
			if (child.localName === 'g') {
				const nested = /^url\(#([^)]+)\)$/.exec(child.getAttribute('mask') ?? '');
				if (nested) next = nested[1] as string;
				visit(child, list, childMatrix);
			} else if (SHAPES.has(child.localName)) {
				// The inverse mask's region: a white rect covering exactly the mask region, first, untransformed.
				const sameRegion = ['x', 'y', 'width', 'height'].every((name) => child.getAttribute(name) === mask.getAttribute(name));
				if (region === null && shapes.length === 0 && transforms.length === 0 && child.localName === 'rect' && !own && sameRegion && child.getAttribute('fill') === '#ffffff') {
					region = child;
					continue;
				}
				shapes.push({ el: child, matrix: childMatrix, transform: list.join(' ') });
			} else unknown = true;
		}
	};
	visit(mask, [], IDENTITY);
	return { shapes, region, next, unknown };
}

/**
 * Rewrite masks, blend modes and filters of a toSVG document (see the
 * module comment). `root` is the `<svg>` element.
 */
export function prepareSvgForPdf(root: Element, warn: DomWarn): void {
	const doc = root.ownerDocument;
	const create = (name: string): Element => doc.createElementNS(SVG_NS, name);
	let defs: Element | null = root.querySelector('defs');
	if (!defs) {
		defs = create('defs');
		root.insertBefore(defs, root.firstChild);
	}
	const masks = new Map<string, Element>();
	for (const mask of Array.from(root.querySelectorAll('mask'))) {
		const id = mask.getAttribute('id');
		if (id) masks.set(id, mask);
	}
	const clips = new Map<string, string | null>();
	/** The clipPath id for a mask (`null`: no clip needed; `undefined`: cannot be clipped, the element is hidden). */
	const clipFor = (maskId: string, owner: Element): { clip: string | null; next: string | null } | undefined => {
		const mask = masks.get(maskId);
		if (!mask) return undefined;
		const { shapes, region, next, unknown } = readMask(mask);
		const nodeId = nodeIdOf(owner);
		if (unknown) warn(nodeId, 'mask_approximated', 'the mask has content other than shapes: only its shapes clip');
		if (clips.has(maskId)) return { clip: clips.get(maskId) ?? null, next };
		let clip: string | null;
		if (region !== null && shapes.length === 0) clip = null; // an inverse mask whose target is hidden: everything shows
		else if (shapes.length === 0) return undefined; // a mask whose target is hidden: nothing shows
		else {
			const clipPath = create('clipPath');
			const id = `${maskId}-pdf-clip`;
			clipPath.setAttribute('id', id);
			clipPath.setAttribute('clipPathUnits', 'userSpaceOnUse');
			const covered = shapes.map((shape) => coverage(shape.el));
			if (covered.some((item) => item === null)) {
				// A stroke-only path or polygon: its ring cannot be a clip, so the masked element is drawn whole.
				warn(nodeId, 'mask_approximated', 'a stroke-only path or polygon mask target cannot be a clip in PDF: the mask was left out');
				clips.set(maskId, null);
				return { clip: null, next };
			}
			if (covered.some((item) => item?.approximate)) warn(nodeId, 'mask_approximated', 'a stroked path or polygon mask target clips to its fill area only in PDF');
			if (region !== null) {
				// Inverse: the region (brought into the target's space) minus the target's coverage, even-odd.
				const shape = shapes[0] as MaskShape;
				const inverse = shape.matrix ? invert(shape.matrix) : null;
				const d = (covered[0] as NonNullable<(typeof covered)[number]>).d;
				if (d === '') {
					// The target covers nothing: everything shows.
					clips.set(maskId, null);
					return { clip: null, next };
				}
				if (!inverse) {
					warn(nodeId, 'mask_approximated', 'an inverse mask could not be expressed as a clip and was left out');
					clips.set(maskId, null);
					return { clip: null, next };
				}
				const num = (name: string): number => Number.parseFloat(region.getAttribute(name) ?? '0') || 0;
				const x = num('x');
				const y = num('y');
				const w = num('width');
				const h = num('height');
				const corners = [
					[x, y],
					[x + w, y],
					[x + w, y + h],
					[x, y + h]
				].map(([px, py]) => [inverse[0] * (px as number) + inverse[2] * (py as number) + inverse[4], inverse[1] * (px as number) + inverse[3] * (py as number) + inverse[5]]);
				const path = create('path');
				path.setAttribute('d', `M${corners.map(([px, py]) => `${n(px as number)} ${n(py as number)}`).join('L')}Z${d}`);
				path.setAttribute('clip-rule', 'evenodd');
				if (shape.transform) path.setAttribute('transform', shape.transform);
				clipPath.appendChild(path);
				if (shapes.length > 1) warn(nodeId, 'mask_approximated', 'an inverse mask with several shapes clips with the first one only');
			} else {
				shapes.forEach((shape, index) => {
					const item = covered[index] as NonNullable<(typeof covered)[number]>;
					if (item.d === '') return;
					const path = create('path');
					path.setAttribute('d', item.d);
					if (item.evenodd) path.setAttribute('clip-rule', 'evenodd');
					if (shape.transform) path.setAttribute('transform', shape.transform);
					clipPath.appendChild(path);
				});
				// The target covers nothing: nothing shows.
				if (clipPath.children.length === 0) return undefined;
			}
			(defs as Element).appendChild(clipPath);
			clip = id;
		}
		clips.set(maskId, clip);
		return { clip, next };
	};

	// Elements that reference a mask, outside mask content (chains are followed from the first mask).
	for (const el of Array.from(root.querySelectorAll('[mask]'))) {
		if (el.closest('mask')) continue;
		const first = /^url\(#([^)]+)\)$/.exec(el.getAttribute('mask') ?? '');
		el.removeAttribute('mask');
		if (!first) continue;
		const chain: string[] = [];
		const seen = new Set<string>();
		let hidden = false;
		for (let id: string | null = first[1] as string; id !== null && !seen.has(id); ) {
			seen.add(id);
			const result = clipFor(id, el);
			if (!result) {
				hidden = true;
				break;
			}
			if (result.clip) chain.push(result.clip);
			id = result.next;
		}
		if (hidden) {
			el.parentElement?.removeChild(el);
			continue;
		}
		const [outer, ...inner] = chain;
		if (outer === undefined) continue;
		el.setAttribute('clip-path', `url(#${outer})`);
		// Intersections: nested groups in the element's own user space.
		for (const id of inner) {
			const group = create('g');
			group.setAttribute('clip-path', `url(#${id})`);
			while (el.firstChild) group.appendChild(el.firstChild);
			el.appendChild(group);
		}
	}
	for (const mask of masks.values()) mask.parentElement?.removeChild(mask);

	for (const el of Array.from(root.querySelectorAll('[style]'))) {
		const style = el.getAttribute('style') ?? '';
		if (!/mix-blend-mode/i.test(style)) continue;
		const mode = /mix-blend-mode\s*:\s*([\w-]+)/i.exec(style)?.[1] ?? '';
		const rest = style
			.split(';')
			.filter((part) => part.trim() !== '' && !/^\s*mix-blend-mode\s*:/i.test(part))
			.join(';');
		if (rest === '') el.removeAttribute('style');
		else el.setAttribute('style', rest);
		warn(nodeIdOf(el), 'blend_dropped', `the ${mode} blend mode is drawn as normal in PDF`);
	}
	for (const el of Array.from(root.querySelectorAll('[filter]'))) {
		if (el.closest('mask, clipPath')) continue;
		el.removeAttribute('filter');
		warn(nodeIdOf(el), 'filter_dropped', 'filters are not drawn in PDF without a rasterize callback');
	}
	for (const filter of Array.from(root.querySelectorAll('filter'))) filter.parentElement?.removeChild(filter);
}

/**
 * An SVG asset's markup without what svg2pdf.js cannot draw or fails on
 * (`<text>` needs `getBBox`, which a Node DOM lacks): `<text>`,
 * `<foreignObject>`, `<filter>` and `<mask>` elements, `filter` / `mask`
 * references, `mix-blend-mode` and, with `styles`, `<style>` sheets (not
 * applied without a browser). `dropped` names what was removed;
 * `undefined` when the markup cannot be parsed as SVG.
 */
export function sanitizeSvgAsset(parser: DOMParser, xml: string, options: { styles: boolean }): { xml: string; dropped: string[] } | undefined {
	const parsed = parser.parseFromString(xml, 'image/svg+xml');
	const root = parsed.documentElement;
	if (!root || root.localName !== 'svg' || parsed.getElementsByTagName('parsererror').length > 0) return undefined;
	const dropped = new Set<string>();
	const elements: Record<string, string> = { text: 'text', foreignobject: 'foreignObject', filter: 'filters', mask: 'masks' };
	if (options.styles) elements.style = '<style> sheets (no CSS without a browser)';
	for (const el of [root, ...Array.from(root.querySelectorAll('*'))]) {
		if (el !== root) {
			const what = elements[el.localName.toLowerCase()];
			if (what !== undefined) {
				dropped.add(what);
				el.parentElement?.removeChild(el);
				continue;
			}
		}
		for (const [name, what] of [
			['filter', 'filters'],
			['mask', 'masks'],
			['mix-blend-mode', 'blend modes']
		] as const) {
			if (el.hasAttribute(name)) {
				el.removeAttribute(name);
				dropped.add(what);
			}
		}
		const style = el.getAttribute('style');
		if (style !== null && /mix-blend-mode|filter\s*:|mask\s*:/i.test(style)) {
			const rest = style
				.split(';')
				.filter((part) => part.trim() !== '' && !/^\s*(?:mix-blend-mode|filter|mask)\s*:/i.test(part))
				.join(';');
			if (rest === '') el.removeAttribute('style');
			else el.setAttribute('style', rest);
			if (/mix-blend-mode/i.test(style)) dropped.add('blend modes');
			if (/filter\s*:/i.test(style)) dropped.add('filters');
			if (/mask\s*:/i.test(style)) dropped.add('masks');
		}
	}
	const Serializer = (globalThis as { XMLSerializer?: new () => XMLSerializer }).XMLSerializer;
	const out = Serializer ? new Serializer().serializeToString(root) : String(root);
	return { xml: out, dropped: [...dropped].sort() };
}
