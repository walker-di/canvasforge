// Mode 2 (CF-402): text helpers of the editable composition (numbers, colours, ids). Pure.
import { parseHexColor } from '@canvasforge/core';
import { escapeHtml } from '../html.js';

/** A number as CSS / attribute text: finite, at most `digits` decimals, no exponent, no trailing zeros. */
export function num(value: number, digits = 4): string {
	if (!Number.isFinite(value)) return '0';
	const fixed = value.toFixed(digits);
	const text = Number(fixed).toString();
	if (!text.includes('e')) return text === '-0' ? '0' : text;
	return fixed.replace(/\.?0+$/u, '');
}

/** Seconds of a time in ms, as timeline text (6 decimals: µs). */
export function sec(ms: number): string {
	return num(ms / 1000, 6);
}

/**
 * Timeline time of an instant event (a visibility change, a raster frame
 * edge) at document ms `ms`, in seconds: half a millisecond early. Frame
 * `k` is drawn at `k / fps` s and shows the document time `frameToMs(k)`
 * (whole ms, never more than half a ms from `k / fps`), so an event at a
 * whole ms `m` is placed between the frames before and at `m` whatever the
 * float rounding of the frame time, and seeking forwards or backwards to a
 * frame gives the same state. Fractional event times (a typewriter's next
 * character) are first rounded up to the frame that shows them.
 */
export function eventSec(ms: number): number {
	return Math.max(0, Number(((Math.ceil(ms - 1e-9) - 0.5) / 1000).toFixed(6)));
}

/** A colour as CSS (`#rrggbb` when opaque, else `rgba()`), like core `parseHexColor`. */
export function cssColor(value: string, alpha = 1): string {
	const { rgb, alpha: a } = parseHexColor(value);
	const total = Math.min(1, Math.max(0, a * alpha));
	const r = (rgb >> 16) & 0xff;
	const g = (rgb >> 8) & 0xff;
	const b = rgb & 0xff;
	if (total >= 1) return `#${rgb.toString(16).padStart(6, '0')}`;
	return `rgba(${r}, ${g}, ${b}, ${num(total, 4)})`;
}

/** `#rrggbb` and alpha of a document colour. */
export function hexAlpha(value: string): { hex: string; alpha: number } {
	const { rgb, alpha } = parseHexColor(value);
	return { hex: `#${rgb.toString(16).padStart(6, '0')}`, alpha };
}

/** Escape text for HTML (attributes and text nodes). */
export const html = escapeHtml;

/** CSS generic families: written unquoted (a quoted `"sans-serif"` names a font, not the generic family). */
const GENERIC = new Set(['serif', 'sans-serif', 'monospace', 'cursive', 'fantasy', 'system-ui', 'ui-serif', 'ui-sans-serif', 'ui-monospace', 'ui-rounded', 'math', 'emoji', 'fangsong']);

/** A family name safe inside a quoted CSS string: quotes, backslashes, controls and `;{}<>` become spaces. */
export function familyName(family: string): string {
	return family
		.replace(/[\u0000-\u001f\u007f"'\\;{}<>]/gu, ' ')
		.replace(/ {2,}/gu, ' ')
		.trim();
}

/** CSS `font-family` value of a text run: the family (quoted unless generic), then `sans-serif`. */
export function fontFamilyCss(family: string): string {
	const safe = familyName(family);
	if (safe === '') return 'sans-serif';
	if (GENERIC.has(safe.toLowerCase())) return safe.toLowerCase();
	return `"${safe}", sans-serif`;
}

/**
 * Allocates element ids: `cf-<kind>-<cleaned id>` (letters, digits, `-`
 * and `_` only, so every id is a plain CSS `#selector` and needs no
 * escaping), with `-2`, `-3`, … when a cleaned id repeats.
 */
export class IdAllocator {
	private readonly used = new Set<string>();
	/** Inserted after `cf-` (a second copy of a scene's elements gets ids of its own). */
	namespace = '';

	id(kind: string, source: string): string {
		const cleaned = source.replace(/[^A-Za-z0-9_-]/gu, '-').replace(/-{2,}/gu, '-') || 'x';
		const base = `cf-${this.namespace}${kind}-${cleaned}`;
		let id = base;
		for (let n = 2; this.used.has(id); n++) id = `${base}-${n}`;
		this.used.add(id);
		return id;
	}
}

/** A JS object literal of GSAP vars (keys quoted only when needed, values JSON). */
export function vars(entries: Readonly<Record<string, string | number | boolean>>): string {
	const parts = Object.entries(entries).map(([key, value]) => {
		const name = /^[A-Za-z_$][\w$]*$/u.test(key) ? key : JSON.stringify(key);
		const text = typeof value === 'number' ? num(value, 6) : JSON.stringify(value);
		return `${name}: ${text}`;
	});
	return `{ ${parts.join(', ')} }`;
}
